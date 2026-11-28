import { describe, expect, it } from 'bun:test';
import Deem from '../src/deem';
import type { DeemValue } from '../src/stdlib';
import { kyrieExpressions } from './kyrie-expressions';

const cases: Array<[string, Record<string, DeemValue>?]> = [
  ['1 + 2 * 3 - 4 / 2 ^ 2'], ['5 < 6 && 7 >= 7'], ['false || !false'],
  ['(+2 != -3) && 4 <= 5'],
  ['#condition ? #yes : #no', { condition: true, yes: 'y', no: 'n' }],
  ['"Hello #name: #{#value + 1}"', { name: 'Ada', value: 2 }],
  ['a_an(apple)'], ['count(#list)', { list: [1, 2] }], ['if(true, yes, no)'],
  ['round(1.6)'], ['floor(1.6)'], ['ceil(1.2)'], ['capitalize(hello)'],
  ['humanize(helloWorld)'], ['len(#object)', { object: { a: 1, b: 2 } }],
  ['sum(#list)', { list: [1, 2, 3] }], ['sum(#rows, score)', { rows: [{ score: 2 }, { score: 3 }] }],
  ['min(3, 1, 2)'], ['max(3, 1, 2)'], ['concat(a, nihil, b)'],
  ['except(#list, #removed)', { list: ['a', 'b'], removed: ['b'] }],
  ['dig(#object, nested, value)', { object: { nested: { value: 7 } } }],
  ['uniq(#list)', { list: ['a', 'a', 'b'] }], ['distribute(8, 3)'],
  ['join(#list, ", ")', { list: ['redDragon', 'blueDragon'] }],
  ['first(#list)', { list: [1, 2] }], ['last(#list)', { list: [1, 2] }], ['roman(49)'],
  ['rand()'], ['oneOf(a, b, c)'], ['pick(#list)', { list: ['a', 'b', 'c'] }],
  ['sample(#list, 2)', { list: ['a', 'b', 'c'] }], ['roll(2, 6)'], ['rollWithDrop(4, 6)'],
  ['alliterate(#list, apple)', { list: ['ant', 'bear', 'adder'] }], ['2d6 + d8'],
  ['false && rand()'], ['true || rand()'], ['true ? rand() : roll(20, 20)'],
  ['#missing'], ['unknown(1)'], ['pick(not_a_list)'], ['round(apple)'], ['@@bad'],
];

type Outcome = { value: DeemValue } | { error: string };
function outcome(runtime: Deem, expression: string, context: Record<string, DeemValue>): Outcome {
  const warn = console.warn;
  console.warn = () => undefined;
  try { return { value: runtime.evaluate(expression, context) }; }
  catch (error) { return { error: (error as Error).message }; }
  finally { console.warn = warn; }
}

describe('compiled evaluator', () => {
  it('matches the interpreter across the language, stdlib, probability functions and seeds', () => {
    for (let seed = 0; seed < 20; seed++) {
      for (const [expression, context = {}] of cases) {
        const compiled = new Deem({ seed, magicVars: { magic: 42 } });
        const interpreted = new Deem({ seed, magicVars: { magic: 42 }, interpreter: true });
        expect(outcome(compiled, expression, context)).toEqual(outcome(interpreted, expression, context));
        // Compare the next draw too, proving skipped branches and draw ordering agree.
        expect(compiled.evaluate('rand()')).toBe(interpreted.evaluate('rand()'));
      }
    }
  });

  it('resolves contextual functions at execution time', () => {
    const compiled = new Deem({ contextualStdlib: context => ({ current: () => context.value ?? null }) });
    expect(compiled.evaluate('current()', { value: 1 })).toBe(1);
    expect(compiled.evaluate('current()', { value: 2 })).toBe(2);
  });

  it('matches for every expression in Kyrie generation data across contexts and seeds', () => {
    const contexts: Record<string, DeemValue>[] = [
      { _epic: false, _index: 0, _kind: { _key: 'hero' }, feature: 'old', affix: 'wood', terrain: 'forest', tier: 'basic', rank: 'low', domain: 'sun', ancestry: 'human', trade: 'grain', kind: 'hero' },
      { _epic: true, _index: 2, _kind: { _key: 'wonder' }, feature: 'high', affix: 'peak', terrain: 'mountain', rank: 'high', population: 'sparse' },
      {},
    ];
    const contextualStdlib = (context: Record<string, DeemValue>) => ({
      defined: (name: string) => Object.hasOwn(context, name),
      lookup: (table: DeemValue, group: DeemValue) => `${String(table)}:${String(group)}`,
      findGroup: (_table: DeemValue, value: DeemValue) => value,
      gen: (type: DeemValue) => type,
      genList: (type: DeemValue, count: number) => Array(count).fill(type),
      select: (table: DeemValue) => ({ _key: table }),
    });
    for (let seed = 0; seed < 20; seed++) {
      for (const context of contexts) {
        for (const expression of kyrieExpressions) {
          const options = { seed, contextualStdlib };
          expect(outcome(new Deem(options), expression, context)).toEqual(
            outcome(new Deem({ ...options, interpreter: true }), expression, context),
          );
        }
      }
    }
  });
});
