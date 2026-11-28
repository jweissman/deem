import Deem from '../src/deem';
import type { DeemValue } from '../src/stdlib';

const mode = process.argv[2] === 'interpreter' ? 'interpreter' : 'compiled';
const corpus: Array<[string, Record<string, DeemValue>]> = [
  ['1 + 2 * 3 - 4 / 2', {}], ['#a > 2 && #b < 9', { a: 4, b: 8 }],
  ['#condition ? #yes : #no', { condition: true, yes: 'yes', no: 'no' }],
  ['"Hello #name: #{#score + 1}"', { name: 'Ada', score: 4 }],
  ['capitalize(humanize(helloWorld))', {}], ['dig(#object, nested, value)', { object: { nested: { value: 7 } } }],
  ['sum(#list) + max(2, 7, 3)', { list: [1, 2, 3] }], ['oneOf(red, green, blue)', {}],
  ['rollWithDrop(4, 6)', {}], ['2d6 + d8', {}],
];
const runtime = () => new Deem({ seed: 'benchmark', interpreter: mode === 'interpreter' });
const elapsed = (work: () => void): number => {
  const start = Bun.nanoseconds();
  work();
  return (Bun.nanoseconds() - start) / 1e6;
};

const cold = corpus.map(([expression, context]) => {
  Deem.clearCache();
  const milliseconds = elapsed(() => runtime().evaluate(expression, context));
  return { expression, milliseconds };
});
Deem.clearCache();
const warmRuntime = runtime();
for (const [expression, context] of corpus) { warmRuntime.evaluate(expression, context); }
const repeats = 10_000;
const warm = corpus.map(([expression, context]) => {
  const milliseconds = elapsed(() => {
    for (let i = 0; i < repeats; i++) { warmRuntime.evaluate(expression, context); }
  });
  return { expression, nanosecondsPerEvaluation: milliseconds * 1e6 / repeats };
});
const warmMilliseconds = elapsed(() => {
  for (let i = 0; i < repeats; i++) {
    for (const [expression, context] of corpus) { warmRuntime.evaluate(expression, context); }
  }
});

Deem.clearCache();
Bun.gc(true);
const heapBefore = process.memoryUsage().heapUsed;
const heapRuntime = runtime();
for (let i = 0; i < 1_000; i++) {
  for (const [expression, context] of corpus) { heapRuntime.evaluate(expression, context); }
}
Bun.gc(true);
const heapAfter = process.memoryUsage().heapUsed;
console.log(JSON.stringify({
  mode,
  expressions: corpus.length,
  cold,
  coldCorpusMilliseconds: cold.reduce((sum, result) => sum + result.milliseconds, 0),
  warm,
  warmNanosecondsPerExpression: warmMilliseconds * 1e6 / (repeats * corpus.length),
  heapBefore,
  heapAfter,
  retainedHeapBytes: heapAfter - heapBefore,
}, null, 2));
