import { describe, expect, it } from 'bun:test';
import Deem from '../src/deem';
import type { DeemValue } from '../src/stdlib';

function both(expression: string, context: Record<string, DeemValue> = {}): DeemValue {
  const compiled = new Deem({ seed: 'structured' }).evaluate(expression, context);
  const interpreted = new Deem({ seed: 'structured', interpreter: true }).evaluate(expression, context);
  expect(compiled).toEqual(interpreted);
  return compiled;
}

describe('structured attribute expressions', () => {
  it('reads static and computed paths', () => {
    const context = {
      character: { stats: { strength: 17 } },
      party: [{ name: 'Ada' }],
      key: 'strength',
    };
    expect(both('#character.stats.strength', context)).toBe(17);
    expect(both('#party[0].name', context)).toBe('Ada');
    expect(both('#character.stats[#key]', context)).toBe(17);
    expect(both('#character.missing', context)).toBeNull();
    expect(both('#character.constructor', context)).toBeNull();
    expect(both('#text[1]', { text: 'abc' })).toBe('b');
  });

  it('short-circuits null-aware access and coalescing', () => {
    expect(both('#room?.exits?.north ?? fallback', { room: null })).toBe('fallback');
    expect(both('#room?.[round(bad)]', { room: null })).toBeNull();
    expect(both('#value ?? rand()', { value: 0 })).toBe(0);
    expect(() => both('#room.exits', { room: null })).toThrow('Cannot access property of null');
    expect(both('false ?? true ? yes : no')).toBe('no');
    expect(both('true || false ? yes : no')).toBe('yes');
    expect(both('#nickname ?? #name', { name: 'Ada' })).toBe('Ada');
    expect(() => both('#nickname', { name: 'Ada' })).toThrow('Undefined variable: nickname');
  });

  it('tests bounded membership without contextual helpers', () => {
    expect(both('#terrain in [forest, marsh]', { terrain: 'forest' })).toBe(true);
    expect(both('#terrain not in [forest, marsh]', { terrain: 'hills' })).toBe(true);
    expect(both('ell in hello')).toBe(true);
    expect(both('name in {name: Ada}')).toBe(true);
    expect(() => both('1 in 2')).toThrow("Right side of 'in'");
  });

  it('builds arrays and objects from attribute context in source order', () => {
    expect(both('{name: #name, scores: [#score, #score + 1]}', { name: 'Ada', score: 4 })).toEqual({
      name: 'Ada', scores: [4, 5],
    });
    expect(both('[]')).toEqual([]);
    expect(both('{}')).toEqual({});
    expect(both('[0, ...#scores, 3]', { scores: [1, 2] })).toEqual([0, 1, 2, 3]);
    expect(both('{...#defaults, danger: 3}', { defaults: { name: 'cave', danger: 1 } })).toEqual({
      name: 'cave', danger: 3,
    });
    expect(() => both('[...#value]', { value: 1 })).toThrow('Array spread expects an array');
    expect(() => both('{...#value}', { value: [] })).toThrow('Object spread expects an object');
  });

  it('reports precise declared paths and dynamic keys', () => {
    const deem = new Deem();
    expect(deem.reads('{score: #character.stats.strength, first: #party[0].name}')).toEqual([
      'character.stats.strength', 'party[0].name',
    ]);
    expect(deem.reads('#tables[#tableName].value')).toEqual(['tables[*].value', 'tableName']);
    expect(deem.reads('lookup(table, group)')).toEqual(['*']);
    expect(deem.reads('"Hello #name"')).toEqual(['*']);
    expect(deem.reads('[...#common, #rare]')).toEqual(['common', 'rare']);
  });

  it('previews deterministic structures without consuming random expressions', () => {
    const deem = new Deem({ seed: 'preview-structures' });
    expect(deem.preview('{name: #person.name, scores: [1, 2]}', { person: { name: 'Ada' } })).toMatchObject({
      status: 'value', value: { name: 'Ada', scores: [1, 2] },
    });
    expect(deem.preview('[rand()]')).toMatchObject({ status: 'residual' });
    expect(deem.preview('[0, ...#scores]', { scores: [1, 2] })).toMatchObject({
      status: 'value', value: [0, 1, 2],
    });
  });

  it('defers later preview errors behind unresolved earlier attributes', () => {
    const deem = new Deem();
    expect(deem.partialEvaluate('[#missing, round(bad)]')).toMatchObject({ status: 'residual' });
    expect(deem.partialEvaluate('{first: #missing, second: round(bad)}')).toMatchObject({ status: 'residual' });
    expect(deem.partialEvaluate('#missing[round(bad)]')).toMatchObject({ status: 'residual' });
    expect(deem.partialEvaluate('[1, round(bad)]')).toMatchObject({ status: 'error' });
  });
});
