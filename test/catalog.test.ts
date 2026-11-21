import { describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInspectorHandler } from '../src/browser';
import { buildCatalog } from '../src/catalog';
import { initProject, sampleProject, validateProject } from '../src/cli';

describe('project catalog and inspection', () => {
  it('describes dependencies, inputs, outputs, unused and broken references', () => {
    const catalog = buildCatalog(
      { names: { discriminator: 'kind', groups: { human: ['Ada', 'Lin'] } }, unusedTable: { discriminator: 'x', groups: { x: [1] } } },
      { person: { name: '=defined("name") ? #name : lookup(names, human)', label: '=#prefix + #name' },
        broken: { child: '=gen(missing)' } },
      ['person'],
    );
    const person = catalog.templates.find(entry => entry.name === 'person')!;
    expect(person.inputs).toEqual(['name', 'prefix']);
    expect(person.outputs).toEqual(['name', 'label', 'id']);
    expect(person.dependencies[0]).toMatchObject({ kind: 'table', target: 'names', group: 'human', broken: false });
    expect(catalog.issues.some(issue => issue.code === 'missing-reference' && issue.target === 'missing')).toBe(true);
    expect(catalog.unused).toContain('unusedTable');
  });

  it('does not treat a dynamic table group expression as a literal group', () => {
    const catalog = buildCatalog(
      { people: { discriminator: 'kind', groups: { any: ['Ada'] } } },
      { person: { name: "=lookup(people, defined('kind') ? #kind : any)" } },
      ['person'],
    );
    expect(catalog.templates[0]?.dependencies[0]?.group).toBeUndefined();
    expect(catalog.issues.some(issue => issue.code === 'missing-group')).toBe(false);
  });

  it('produces repeatable samples and serves the same catalog over HTTP', async () => {
    const root = mkdtempSync(join(tmpdir(), 'deem-catalog-'));
    try {
      initProject({ targetDir: root, scenario: 'default' });
      writeFileSync(join(root, 'deem.run.json'), JSON.stringify({ scenario: 'default', type: 'encounter' }));
      const first = sampleProject({ settingDir: root, type: 'encounter', seed: 'sample', samples: 8 });
      const second = sampleProject({ settingDir: root, type: 'encounter', seed: 'sample', samples: 8 });
      expect(first.outputs).toEqual(second.outputs);
      expect(first.distributions.some(item => item.path === 'danger')).toBe(true);
      const handler = createInspectorHandler({ settingDir: root });
      const response = await handler(new Request('http://local/api/catalog'));
      expect(response.status).toBe(200);
      expect((await response.json() as { templates: unknown[] }).templates.length).toBe(2);
      const page = await (await handler(new Request('http://local/'))).text();
      expect(page).toContain('2 templates');
      expect(page).not.toContain('loading…');
      expect(page).toContain('Explorer');
      const script = page.match(/<script>([\s\S]*)<\/script>/)?.[1];
      expect(script).toBeDefined();
      expect(() => new Function(script!)).not.toThrow();
      const generated = await handler(new Request('http://local/api/generate', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'room', seed: 'browser', inputs: { terrain: 'forest' } }),
      }));
      expect(generated.status).toBe(200);
      expect((await generated.json() as { prettyTrace: string }).prettyTrace).toContain('run');
      const warnings = await handler(new Request('http://local/warnings'));
      expect(await warnings.text()).toContain("route='warnings'");
      const audit = await handler(new Request('http://local/api/audit'));
      expect((await audit.json() as { templates: unknown[] }).templates.length).toBe(2);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('does not block a valid root because an unrelated template is broken', () => {
    const root = mkdtempSync(join(tmpdir(), 'deem-reachable-'));
    try {
      initProject({ targetDir: root, scenario: 'default' });
      const templatePath = join(root, 'data/default/templates/deem.templates.json');
      const templates = {
        valid: { value: 'ok' },
        unusedBroken: { value: '=lookup(missing, default)' },
      };
      writeFileSync(templatePath, JSON.stringify(templates));
      expect(validateProject({ settingDir: root, type: 'valid' }).ok).toBe(true);
      expect(validateProject({ settingDir: root, type: 'unusedBroken' }).ok).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
