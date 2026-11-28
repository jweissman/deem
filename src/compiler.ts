import type { Expression } from './preview';
import type { DeemFunc, DeemValue } from './stdlib';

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
    return this.operation(expression.operator, expression.args.map(arg => this.compile(arg)));
  }

  private static reference(key: string): Evaluator {
    return (runtime, context) => {
      const value = context[key] ?? runtime.magicVars[key];
      if (value === undefined) {
        if (Object.keys(context).includes(key)) { return null; }
        throw new Error(`Undefined variable: ${key} (available: ${Object.keys(context).join(', ')}); (magic: ${Object.keys(runtime.magicVars).join(', ')})`);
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
    if (operator === '?:') { return (runtime, context) => args[0]!(runtime, context) ? args[1]!(runtime, context) : args[2]!(runtime, context); }
    if (operator === '!') { return (runtime, context) => !args[0]!(runtime, context); }
    if (operator === '+u') { return (runtime, context) => args[0]!(runtime, context); }
    if (operator === '-u') { return (runtime, context) => -(args[0]!(runtime, context) as number); }
    if (operator.startsWith('call:')) { return this.call(operator.slice(5), args); }
    return this.binary(operator, args);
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
      case '+': return apply((a, b) => (a as number) + (b as number));
      case '-': return apply((a, b) => (a as number) - (b as number));
      case '*': return apply((a, b) => (a as number) * (b as number));
      case '/': return apply((a, b) => (a as number) / (b as number));
      case '^': return apply((a, b) => Math.pow(a as number, b as number));
      default: throw new Error(`Unsupported operator: ${operator}`);
    }
  }
}
