import type { DeemValue } from './stdlib';
import type { TemplateProps } from './Template';

export type CatalogDependencyKind = 'template' | 'table';
export type CatalogDependency = {
  kind: CatalogDependencyKind;
  target: string;
  property: string;
  operation: string;
  expression: string;
  group?: string;
  broken: boolean;
};
export type CatalogIssue = {
  severity: 'error' | 'warning';
  code: 'missing-reference' | 'missing-group' | 'forward-reference' | 'unused-definition';
  message: string;
  source?: string;
  property?: string;
  target?: string;
};
export type TemplateCatalogEntry = {
  kind: 'template';
  name: string;
  inputs: string[];
  outputs: string[];
  internal: string[];
  dependencies: CatalogDependency[];
  expressions: Record<string, string>;
};
export type TableCatalogEntry = {
  kind: 'table';
  name: string;
  discriminator: string;
  groups: Array<{ name: string; rows: number; weightedRows: number }>;
  rows: number;
  usedBy: string[];
};
export type ProjectCatalog = {
  templates: TemplateCatalogEntry[];
  tables: TableCatalogEntry[];
  issues: CatalogIssue[];
  roots: string[];
  unused: string[];
};

type TableDefinition = { discriminator: string; groups: Record<string, DeemValue | DeemValue[]> };

const normalizedKey = (key: string): string => key.replace(/^[>*^]/, '');
const publicOutput = (key: string): boolean => !['_', '*', '^', '!'].includes(key[0] ?? '');
const walkStrings = (value: unknown, visit: (source: string) => void): void => {
  if (typeof value === 'string') { visit(value); return; }
  if (Array.isArray(value)) { for (const item of value) { walkStrings(item, visit); } return; }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) { walkStrings(item, visit); }
  }
};

const calls = (source: string): Array<{ operation: string; target: string; group?: string }> => {
  const found: Array<{ operation: string; target: string; group?: string }> = [];
  const operations = 'lookup|lookupUnique|select|gather|gatherEntries|gen|genIsolated|genList|genListIsolated|mapGenList';
  const argument = String.raw`(?:["']([^"']+)["']|([A-Za-z_$][\w$]*))`;
  const pattern = new RegExp(
    String.raw`\b(${operations})\s*\(\s*${argument}(?:\s*,\s*${argument}(?=\s*[,)]))?`,
    'g',
  );
  for (const match of source.matchAll(pattern)) {
    found.push({ operation: match[1]!, target: match[2] ?? match[3]!, group: match[4] ?? match[5] });
  }
  return found;
};

export const buildCatalog = (
  tables: Record<string, TableDefinition>,
  templates: Record<string, TemplateProps>,
  roots: string[] = [],
): ProjectCatalog => {
  const tableNames = new Set(Object.keys(tables));
  const templateNames = new Set(Object.keys(templates));
  const entries: TemplateCatalogEntry[] = [];
  const issues: CatalogIssue[] = [];
  const incoming = new Map<string, Set<string>>();

  for (const [name, props] of Object.entries(templates)) {
    const keys = Object.keys(props).map(normalizedKey);
    const keySet = new Set(keys);
    const seen = new Set<string>();
    const inputs = new Set<string>();
    const dependencies: CatalogDependency[] = [];
    const expressions: Record<string, string> = {};
    for (const [sourceKey, value] of Object.entries(props)) {
      const property = normalizedKey(sourceKey);
      walkStrings(value, (source) => {
        if (!source.startsWith('=')) { return; }
        expressions[property] = source;
        for (const ref of source.matchAll(/#([A-Za-z_$][\w$]*)/g)) {
          const target = ref[1]!;
          if (!keySet.has(target) || target === property) { inputs.add(target); }
          else if (!seen.has(target) && target !== property) {
            issues.push({ severity: 'warning', code: 'forward-reference', source: name, property,
              target, message: `Template "${name}" property "${property}" references "${target}" before it is assembled.` });
          }
        }
        for (const call of calls(source)) {
          const isGeneration = call.operation.startsWith('gen') || call.operation === 'mapGenList';
          const kind: CatalogDependencyKind = isGeneration ? 'template' : 'table';
          const exists = kind === 'template' ? templateNames.has(call.target) : tableNames.has(call.target);
          dependencies.push({ kind, target: call.target, property, operation: call.operation,
            expression: source, group: kind === 'table' ? call.group : undefined, broken: !exists });
          if (exists) {
            const users = incoming.get(call.target) ?? new Set<string>();
            users.add(name);
            incoming.set(call.target, users);
          } else {
            issues.push({ severity: 'error', code: 'missing-reference', source: name, property, target: call.target,
              message: `Template "${name}" property "${property}" ${call.operation}() references missing ${kind} "${call.target}".` });
          }
          if (exists && kind === 'table' && call.group && call.group !== 'default'
            && !call.group.startsWith('#') && !(call.group in tables[call.target]!.groups)) {
            issues.push({ severity: 'error', code: 'missing-group', source: name, property, target: call.target,
              message: `Template "${name}" property "${property}" references missing group "${call.group}" `
                + `in table "${call.target}".` });
          }
        }
      });
      seen.add(property);
    }
    const outputs = Object.keys(props).filter(publicOutput).map(normalizedKey).filter(k => k !== '__no_id');
    if (props.__no_id !== true && !outputs.includes('id')) { outputs.push('id'); }
    entries.push({ kind: 'template', name, inputs: [...inputs].sort(), outputs: [...new Set(outputs)],
      internal: Object.keys(props).filter(k => !publicOutput(k)).map(normalizedKey), dependencies, expressions });
  }

  const rootSet = new Set(roots.filter(x => templateNames.has(x) || tableNames.has(x)));
  const unused = [...templateNames, ...tableNames].filter(name => !incoming.has(name) && !rootSet.has(name)).sort();
  for (const name of unused) {
    issues.push({ severity: 'warning', code: 'unused-definition', source: name,
      message: `${templateNames.has(name) ? 'Template' : 'Table'} "${name}" is not referenced.` });
  }
  const tableEntries: TableCatalogEntry[] = Object.entries(tables).map(([name, table]) => {
    const groups = Object.entries(table.groups).map(([groupName, raw]) => {
      const rows = Array.isArray(raw) ? raw : [raw];
      return { name: groupName, rows: rows.reduce<number>((sum, row) => {
        const weight = typeof row === 'object' && row !== null && !Array.isArray(row)
          ? (row as Record<string, unknown>).__weight : undefined;
        return sum + (typeof weight === 'number' ? weight : 1);
      }, 0), weightedRows: rows.filter(row =>
          typeof row === 'object' && row !== null && !Array.isArray(row) && '__weight' in row).length };
    });
    return { kind: 'table' as const, name, discriminator: table.discriminator, groups,
      rows: groups.reduce<number>((sum, group) => sum + group.rows, 0),
      usedBy: [...(incoming.get(name) ?? [])].sort() };
  });
  return { templates: entries.sort((a, b) => a.name.localeCompare(b.name)),
    tables: tableEntries.sort((a, b) => a.name.localeCompare(b.name)), issues, roots: [...rootSet], unused };
};
