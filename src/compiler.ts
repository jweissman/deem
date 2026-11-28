import type { Expression } from './preview';
import type { DeemFunc, DeemValue } from './stdlib';
import { MissingReferenceError } from './errors';

export type EvalContext = { [key: string]: DeemValue };
export type CompilerRuntime = {
  magicVars: Record<string, DeemValue>;
  evaluate(expression: string, context: EvalContext): DeemValue;
  requireFunction(name: string, context: EvalContext): DeemFunc;
};
export type Evaluator = (runtime: CompilerRuntime, context: EvalContext) => DeemValue;

export class ExpressionCompiler {
  static compile(expression: Expression): Evaluator {
    if (expression.kind === 'value') {
      const value = expression.value;
      return () => value;
    }
    if (expression.kind === 'reference') { return this.reference(expression.name); }
    if (expression.kind === 'dice') {
      const { count, sides } = expression;
      return (runtime, context) => runtime.requireFunction('roll', context)(count, sides);
    }
    if (expression.kind === 'opaque') { return this.interpolation(expression.source); }
    if (expression.kind === 'spread') { throw new Error('Spread is only valid inside an array or object literal'); }
    if (expression.kind === 'array') {
      const items = expression.items.map(item => ({
        spread: item.kind === 'spread',
        evaluate: this.compile(item.kind === 'spread' ? item.value : item),
      }));
      return (runtime, context) => {
        const result: DeemValue[] = [];
        for (const item of items) {
          const value = item.evaluate(runtime, context);
          if (!item.spread) { result.push(value); continue; }
          if (!Array.isArray(value)) { throw new Error(`Array spread expects an array, got: ${typeof value}`); }
          result.push(...value);
        }
        return result;
      };
    }
    if (expression.kind === 'object') {
      const entries = expression.entries.map(entry => ({ ...entry, evaluate: this.compile(entry.value) }));
      return (runtime, context) => {
        const result: Record<string, DeemValue> = {};
        for (const entry of entries) {
          const value = entry.evaluate(runtime, context);
          if (entry.key !== undefined) { this.setOwn(result, entry.key, value); continue; }
          if (!value || typeof value !== 'object' || Array.isArray(value)) {
            throw new Error(`Object spread expects an object, got: ${Array.isArray(value) ? 'array' : typeof value}`);
          }
          for (const key of Object.keys(value)) { this.setOwn(result, key, value[key]!); }
        }
        return result;
      };
    }
    if (expression.kind === 'access') {
      const base = this.compile(expression.base);
      const key = typeof expression.key === 'string' ? expression.key : this.compile(expression.key);
      return this.access(base, key, expression.optional);
    }
    return this.operation(expression.operator, expression.args.map(arg => this.compile(arg)));
  }

  private static reference(key: string): Evaluator {
    return (runtime, context) => {
      const value = context[key] ?? runtime.magicVars[key];
      if (value === undefined) {
        if (Object.keys(context).includes(key)) { return null; }
        throw new MissingReferenceError(`Undefined variable: ${key} (available: ${Object.keys(context).join(', ')}); (magic: ${Object.keys(runtime.magicVars).join(', ')})`);
      }
      return value;
    };
  }

  private static interpolation(source: string): Evaluator {
    const raw = source.slice(1, -1);
    return (runtime, context) => {
      let result = '';
      let cursor = 0;
      const regex = /#\{(.*?)\}/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(raw)) !== null) {
        result += raw.slice(cursor, match.index);
        result += runtime.evaluate(match[1] ?? '', context) as string;
        cursor = match.index + match[0].length;
      }
      result += raw.slice(cursor);
      return result.replace(/#([a-zA-Z_][a-zA-Z0-9_]*)/g, (_, name: string) => {
        const value = context[name] ?? runtime.magicVars[name];
        if (value === undefined) {
          throw new Error(`Undefined variable in string interpolation: ${name} (available: ${Object.keys(context).join(', ')}); (magic: ${Object.keys(runtime.magicVars).join(', ')})`);
        }
        return value as string;
      });
    };
  }

  private static operation(operator: string, args: Evaluator[]): Evaluator {
    if (operator === '&&') { return (runtime, context) => args[0]!(runtime, context) && args[1]!(runtime, context); }
    if (operator === '||') { return (runtime, context) => args[0]!(runtime, context) || args[1]!(runtime, context); }
    if (operator === '??') {
      return (runtime, context) => {
        try {
          const value = args[0]!(runtime, context);
          return value === null || value === undefined ? args[1]!(runtime, context) : value;
        } catch (error) {
          if (error instanceof MissingReferenceError) { return args[1]!(runtime, context); }
          throw error;
        }
      };
    }
    if (operator === '?:') { return (runtime, context) => args[0]!(runtime, context) ? args[1]!(runtime, context) : args[2]!(runtime, context); }
    if (operator === '!') { return (runtime, context) => !args[0]!(runtime, context); }
    if (operator === '+u') { return (runtime, context) => args[0]!(runtime, context); }
    if (operator === '-u') { return (runtime, context) => -(args[0]!(runtime, context) as number); }
    if (operator.startsWith('call:')) { return this.call(operator.slice(5), args); }
    return this.binary(operator, args);
  }

  private static access(base: Evaluator, key: string | Evaluator, optional: boolean): Evaluator {
    return (runtime, context) => {
      const target = base(runtime, context);
      if (target === null || target === undefined) { return this.readProperty(target, '', optional); }
      const property = typeof key === 'string' ? key : key(runtime, context);
      return this.readProperty(target, property, optional);
    };
  }

  static readProperty(target: DeemValue | undefined, property: DeemValue, optional: boolean): DeemValue {
    if (target === null || target === undefined) {
      if (optional) { return null; }
      throw new Error(`Cannot access property of ${String(target)}`);
    }
    if (typeof property !== 'string' && typeof property !== 'number') {
      throw new Error(`Property key must be a string or number, got: ${typeof property}`);
    }
    if ((typeof target !== 'object' && typeof target !== 'string') || !Object.hasOwn(Object(target), property)) {
      return null;
    }
    return (target as Record<string | number, DeemValue>)[property] as DeemValue;
  }

  private static call(name: string, args: Evaluator[]): Evaluator {
    return (runtime, context) => {
      const values = args.map(arg => arg(runtime, context));
      return runtime.requireFunction(name, context)(...values);
    };
  }

  private static binary(operator: string, args: Evaluator[]): Evaluator {
    const apply = (operation: (left: DeemValue, right: DeemValue) => DeemValue): Evaluator =>
      (runtime, context) => operation(args[0]!(runtime, context), args[1]!(runtime, context));
    switch (operator) {
      case '<': return apply((a, b) => (a as number) < (b as number));
      case '>': return apply((a, b) => (a as number) > (b as number));
      case '==': return apply((a, b) => a === b);
      case '!=': return apply((a, b) => a !== b);
      case '<=': return apply((a, b) => (a as number) <= (b as number));
      case '>=': return apply((a, b) => (a as number) >= (b as number));
      case 'in': return apply((a, b) => this.includes(b, a));
      case 'not in': return apply((a, b) => !this.includes(b, a));
      case '+': return apply((a, b) => (a as number) + (b as number));
      case '-': return apply((a, b) => (a as number) - (b as number));
      case '*': return apply((a, b) => (a as number) * (b as number));
      case '/': return apply((a, b) => (a as number) / (b as number));
      case '^': return apply((a, b) => Math.pow(a as number, b as number));
      default: throw new Error(`Unsupported operator: ${operator}`);
    }
  }

  static includes(collection: DeemValue, value: DeemValue): boolean {
    if (Array.isArray(collection) || typeof collection === 'string') { return collection.includes(value as never); }
    if (collection && typeof collection === 'object' && typeof value === 'string') {
      return Object.hasOwn(collection, value);
    }
    throw new Error(`Right side of 'in' must be an array, string, or object, got: ${typeof collection}`);
  }

  private static setOwn(target: Record<string, DeemValue>, key: string, value: DeemValue): void {
    Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
  }
}
