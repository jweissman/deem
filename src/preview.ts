import type * as ohm from 'ohm-js';
import type { DeemValue } from './stdlib';

export type Expression =
  | { kind: 'value'; value: DeemValue }
  | { kind: 'reference'; name: string }
  | { kind: 'dice'; count: number; sides: number }
  | { kind: 'opaque'; source: string; reason: string }
  | { kind: 'spread'; value: Expression }
  | { kind: 'array'; items: Expression[] }
  | { kind: 'object'; entries: Array<{ key?: string; value: Expression }> }
  | { kind: 'access'; base: Expression; key: string | Expression; optional: boolean }
  | { kind: 'operation'; operator: string; args: Expression[] };
export type PartialResult =
  | { status: 'value'; expression: Expression; value: DeemValue }
  | { status: 'residual'; expression: Expression }
  | { status: 'error'; expression?: Expression; error: Error };
export type Bounds = { min: number; max: number };
export type Explanation = { text: string; bounds?: Bounds; expression: Expression; unresolved: string[] };
export type ExplainStyle = 'compact' | 'descriptive' | 'technical';

type TreeNode = ohm.Node & { tree: Expression };

export class ExpressionTools {
  static reads(expression: Expression): string[] {
    const reads = new Set<string>();
    const path = (expr: Expression): string | undefined => {
      if (expr.kind === 'reference') { return expr.name; }
      if (expr.kind !== 'access') { return undefined; }
      const base = path(expr.base);
      if (!base) { return undefined; }
      if (typeof expr.key === 'string') { return `${base}.${expr.key}`; }
      if (expr.key.kind === 'value' && (typeof expr.key.value === 'string' || typeof expr.key.value === 'number')) {
        return `${base}[${JSON.stringify(expr.key.value)}]`;
      }
      return `${base}[*]`;
    };
    const visit = (expr: Expression): void => {
      if (expr.kind === 'reference') { reads.add(expr.name); return; }
      if (expr.kind === 'opaque' || expr.kind === 'dice') { reads.add('*'); return; }
      if (expr.kind === 'spread') { visit(expr.value); return; }
      if (expr.kind === 'array') { expr.items.forEach(visit); return; }
      if (expr.kind === 'object') { expr.entries.forEach(entry => visit(entry.value)); return; }
      if (expr.kind === 'access') {
        reads.add(path(expr) ?? '*');
        const visitKeys = (access: Expression): void => {
          if (access.kind !== 'access') { return; }
          visitKeys(access.base);
          if (typeof access.key !== 'string') { visit(access.key); }
        };
        visitKeys(expr);
        return;
      }
      if (expr.kind === 'operation') {
        if (expr.operator.startsWith('call:')) { reads.add('*'); }
        expr.args.forEach(visit);
      }
    };
    visit(expression);
    return [...reads];
  }

  static semantics(grammar: ohm.Grammar) {
    const binary = (left: TreeNode, op: ohm.Node, right: TreeNode): Expression =>
      ({ kind: 'operation', operator: op.sourceString, args: [left.tree, right.tree] });
    const actions: ohm.ActionDict<Expression> = {
      _nonterminal(...children) {
        if (children.length === 1) { return (children[0] as TreeNode).tree; }
        throw new Error(`Unsupported syntax: ${this.sourceString}`);
      },
      NullishExp_coalesce(left, op, right) { return binary(left as TreeNode, op, right as TreeNode); },
      TernaryExp_ternary(cond, _q, yes, _c, no) {
        return { kind: 'operation', operator: '?:', args: [cond.tree, yes.tree, no.tree] as Expression[] };
      },
      PriExp_paren(_l, exp, _r) { return exp.tree as Expression; },
      PriExp_pos(_op, exp) { return { kind: 'operation', operator: '+u', args: [exp.tree as Expression] }; },
      PriExp_neg(_op, exp) { return { kind: 'operation', operator: '-u', args: [exp.tree as Expression] }; },
      LogExp_not(_op, exp) { return { kind: 'operation', operator: '!', args: [exp.tree as Expression] }; },
      PriExp_property(base, _dot, key) {
        return { kind: 'access', base: base.tree as Expression, key: key.sourceString, optional: false };
      },
      PriExp_optionalProperty(base, _dot, key) {
        return { kind: 'access', base: base.tree as Expression, key: key.sourceString, optional: true };
      },
      PriExp_index(base, _l, key, _r) {
        return { kind: 'access', base: base.tree as Expression, key: key.tree as Expression, optional: false };
      },
      PriExp_optionalIndex(base, _dot, _l, key, _r) {
        return { kind: 'access', base: base.tree as Expression, key: key.tree as Expression, optional: true };
      },
      FunctionCall(name, _l, list, _r) {
        const args: Expression[] = [];
        if (list.children.length) {
          const argList = list.children[0]!;
          args.push((argList.children[0] as TreeNode).tree);
          for (const arg of argList.children[2]!.children) { args.push((arg as TreeNode).tree); }
        }
        return { kind: 'operation', operator: `call:${name.sourceString}`, args };
      },
      ArrayLiteral(_l, list, _r) {
        return { kind: 'array', items: list.asIteration().children.map(child => (child as TreeNode).tree) };
      },
      ArrayElement_spread(_dots, value) { return { kind: 'spread', value: value.tree as Expression }; },
      ArrayElement_value(value) { return value.tree as Expression; },
      ObjectLiteral(_l, list, _r) {
        return {
          kind: 'object',
          entries: list.asIteration().children.map(child => (child as unknown as { tree: {
            key?: string; value: Expression;
          } }).tree),
        };
      },
      ObjectEntry_spread(_dots, value) {
        return { value: value.tree as Expression } as unknown as Expression;
      },
      ObjectEntry_property(key, _colon, value) {
        return { key: key.sourceString, value: value.tree as Expression } as unknown as Expression;
      },
      ident(_initial, _rest) {
        return this.sourceString.startsWith('#')
          ? { kind: 'reference', name: this.sourceString.slice(1) }
          : { kind: 'value', value: this.sourceString };
      },
      number(_num) { return { kind: 'value', value: parseFloat(this.sourceString) }; },
      bool(_val) { return { kind: 'value', value: this.sourceString === 'true' }; },
      nihil(_val) { return { kind: 'value', value: null }; },
      strlit_single_quote(_l, chars, _r) { return { kind: 'value', value: chars.sourceString }; },
      strlit_double_quote(_l, _chars, _r) {
        return { kind: 'opaque', source: this.sourceString, reason: 'string interpolation deferred' };
      },
      dice_multi(count, _d, sides) {
        return { kind: 'dice', count: parseInt(count.sourceString), sides: parseInt(sides.sourceString) };
      },
      dice_single(_d, sides) { return { kind: 'dice', count: 1, sides: parseInt(sides.sourceString) }; },
    };
    for (const rule of ['LogExp_and', 'LogExp_or', 'CompExp_lt', 'CompExp_gt', 'CompExp_eq',
      'CompExp_neq', 'CompExp_lte', 'CompExp_gte', 'AddExp_plus', 'AddExp_minus',
      'CompExp_in', 'MulExp_times', 'MulExp_divide', 'ExpExp_power']) {
      actions[rule] = binary as ohm.Action<Expression>;
    }
    actions.CompExp_notIn = ((left: TreeNode, _not: ohm.Node, _in: ohm.Node, right: TreeNode) => ({
      kind: 'operation', operator: 'not in', args: [left.tree, right.tree],
    })) as ohm.Action<Expression>;
    return grammar.createSemantics().addAttribute('tree', actions);
  }

  static serialize(expr: Expression, bindings: Record<string, DeemValue>, reserved = new Set<string>()): string {
    if (expr.kind === 'value') {
      let key = `__preview_${Object.keys(bindings).length}`;
      while (reserved.has(key) || Object.hasOwn(bindings, key)) { key += '_'; }
      bindings[key] = expr.value;
      return `#${key}`;
    }
    if (expr.kind === 'reference') { return `#${expr.name}`; }
    if (expr.kind === 'dice') { return `${expr.count}d${expr.sides}`; }
    if (expr.kind === 'opaque') { return expr.source; }
    if (expr.kind === 'spread') { return `...${this.serialize(expr.value, bindings, reserved)}`; }
    if (expr.kind === 'array') { return `[${expr.items.map(item => this.serialize(item, bindings, reserved)).join(', ')}]`; }
    if (expr.kind === 'object') {
      return `{${expr.entries.map(entry => entry.key === undefined
        ? `...${this.serialize(entry.value, bindings, reserved)}`
        : `${entry.key}: ${this.serialize(entry.value, bindings, reserved)}`).join(', ')}}`;
    }
    if (expr.kind === 'access') {
      const base = this.serialize(expr.base, bindings, reserved);
      const marker = expr.optional ? '?.' : '.';
      return typeof expr.key === 'string'
        ? `${base}${marker}${expr.key}`
        : `${base}${expr.optional ? '?.' : ''}[${this.serialize(expr.key, bindings, reserved)}]`;
    }
    const args = expr.args.map(arg => this.serialize(arg, bindings, reserved));
    if (expr.operator.startsWith('call:')) { return `${expr.operator.slice(5)}(${args.join(', ')})`; }
    if (expr.operator === '?:') { return `(${args[0]} ? ${args[1]} : ${args[2]})`; }
    if (args.length === 1) { return `(${expr.operator.replace('u', '')}${args[0]})`; }
    return `(${args[0]} ${expr.operator} ${args[1]})`;
  }

  static specialize(expr: Expression, resolve: (name: string) => Expression,
    evaluate: (expr: Expression) => DeemValue): Expression {
    if (expr.kind === 'reference') { return resolve(expr.name); }
    if (expr.kind === 'spread') {
      return { ...expr, value: this.specialize(expr.value, resolve, evaluate) };
    }
    if (expr.kind === 'array') {
      const result: Expression = { ...expr, items: this.specializeOrdered(expr.items, resolve, evaluate) };
      return result.items.every(item => item.kind === 'value'
        || (item.kind === 'spread' && item.value.kind === 'value'))
        ? { kind: 'value', value: evaluate(result) }
        : result;
    }
    if (expr.kind === 'object') {
      const values = this.specializeOrdered(expr.entries.map(entry => entry.value), resolve, evaluate);
      const result: Expression = {
        ...expr,
        entries: expr.entries.map((entry, index) => ({ ...entry, value: values[index]! })),
      };
      return result.entries.every(entry => entry.value.kind === 'value')
        ? { kind: 'value', value: evaluate(result) }
        : result;
    }
    if (expr.kind === 'access') {
      const base = this.specialize(expr.base, resolve, evaluate);
      if (expr.optional && base.kind === 'value' && (base.value === null || base.value === undefined)) {
        return { kind: 'value', value: null };
      }
      let key = expr.key;
      if (typeof key !== 'string') {
        try { key = this.specialize(key, resolve, evaluate); }
        catch (error) {
          if (base.kind === 'value') { throw error; }
        }
      }
      const result: Expression = {
        ...expr,
        base,
        key,
      };
      return base.kind === 'value' && (typeof key === 'string' || key.kind === 'value')
        ? { kind: 'value', value: evaluate(result) }
        : result;
    }
    if (expr.kind !== 'operation') { return expr; }
    if (!expr.args.length) {
      const value = evaluate(expr);
      return value === undefined ? expr : { kind: 'value', value };
    }
    const first = this.specialize(expr.args[0]!, resolve, evaluate);
    if (first.kind === 'value') {
      if (expr.operator === '?:') {
        return this.specialize(expr.args[first.value ? 1 : 2]!, resolve, evaluate);
      }
      if ((expr.operator === '&&' && !first.value) || (expr.operator === '||' && first.value)
        || (expr.operator === '??' && first.value !== null && first.value !== undefined)) { return first; }
    }
    const args = [first];
    let deferred = first.kind !== 'value';
    for (const arg of expr.args.slice(1)) {
      try {
        const specialized = this.specialize(arg, resolve, evaluate);
        args.push(specialized);
        deferred ||= specialized.kind !== 'value';
      } catch (error) {
        if (!deferred) { throw error; }
        args.push(arg);
        deferred = true;
      }
    }
    const result: Expression = { ...expr, args };
    if (args.every(arg => arg.kind === 'value')) {
      const value = evaluate(result);
      // Some legacy core functions can return undefined despite DeemValue's type.
      if (value !== undefined) { return { kind: 'value', value }; }
    }
    return result;
  }

  private static specializeOrdered(expressions: Expression[], resolve: (name: string) => Expression,
    evaluate: (expr: Expression) => DeemValue): Expression[] {
    const results: Expression[] = [];
    let deferred = false;
    for (const expression of expressions) {
      try {
        const result = this.specialize(expression, resolve, evaluate);
        results.push(result);
        deferred ||= result.kind !== 'value' && !(result.kind === 'spread' && result.value.kind === 'value');
      } catch (error) {
        if (!deferred) { throw error; }
        results.push(expression);
      }
    }
    return results;
  }

  static bounds(expr: Expression): Bounds | undefined {
    if (expr.kind === 'value' && typeof expr.value === 'number' && Number.isFinite(expr.value)) {
      return { min: expr.value, max: expr.value };
    }
    if (expr.kind === 'dice' && Number.isSafeInteger(expr.count) && expr.count >= 0
      && Number.isSafeInteger(expr.sides) && expr.sides > 0 && Number.isSafeInteger(expr.count * expr.sides)) {
      return { min: expr.count, max: expr.count * expr.sides };
    }
    if (expr.kind !== 'operation') { return undefined; }
    if (!expr.args.length) { return undefined; }
    const a = this.bounds(expr.args[0]!);
    const b = expr.args[1] && this.bounds(expr.args[1]);
    if (!a) { return undefined; }
    if (expr.operator === '-u') { return { min: -a.max, max: -a.min }; }
    if (expr.operator === '+u') { return a; }
    if (!b) { return undefined; }
    let values: number[];
    if (expr.operator === '+') { values = [a.min + b.min, a.max + b.max]; }
    else if (expr.operator === '-') { values = [a.min - b.max, a.max - b.min]; }
    else if (expr.operator === '*') { values = [a.min*b.min, a.min*b.max, a.max*b.min, a.max*b.max]; }
    else { return undefined; }
    if (!values.every(Number.isFinite)) { return undefined; }
    return { min: Math.min(...values), max: Math.max(...values) };
  }

  static explain(expression: Expression, style: ExplainStyle = 'compact', allowBounds = true): Explanation {
    const unresolved: string[] = [];
    let dice = 0;
    const render = (expr: Expression): string => {
      if (expr.kind === 'value') { return typeof expr.value === 'string' ? expr.value : JSON.stringify(expr.value); }
      if (expr.kind === 'reference') { unresolved.push(`#${expr.name}`); return expr.name; }
      if (expr.kind === 'opaque') { unresolved.push(expr.reason); return expr.source; }
      if (expr.kind === 'spread') { return `...${render(expr.value)}`; }
      if (expr.kind === 'array') { return `[${expr.items.map(render).join(', ')}]`; }
      if (expr.kind === 'object') {
        return `{${expr.entries.map(entry => entry.key === undefined
          ? `...${render(entry.value)}` : `${entry.key}: ${render(entry.value)}`).join(', ')}}`;
      }
      if (expr.kind === 'access') {
        const base = render(expr.base);
        return typeof expr.key === 'string'
          ? `${base}${expr.optional ? '?.' : '.'}${expr.key}`
          : `${base}${expr.optional ? '?.' : ''}[${render(expr.key)}]`;
      }
      if (expr.kind === 'dice') {
        dice += expr.count;
        return style === 'descriptive' ? `roll ${expr.count} ${expr.sides}-sided dice` : `${expr.count}d${expr.sides}`;
      }
      const args = expr.args.map(render);
      if (expr.operator.startsWith('call:')) { unresolved.push(expr.operator.slice(5)); return `${expr.operator.slice(5)}(${args.join(', ')})`; }
      if (expr.operator === '?:') { return `if ${args[0]}, then ${args[1]}, otherwise ${args[2]}`; }
      if (args.length === 1) { return `${expr.operator.replace('u', '')}(${args[0]})`; }
      const words: Record<string, string> = {
        '>': 'is greater than', '<': 'is less than', '==': 'equals', '!=': 'does not equal',
        '>=': 'is at least', '<=': 'is at most', '&&': 'and', '||': 'or',
      };
      return `(${args[0]} ${style === 'technical' ? expr.operator : words[expr.operator] ?? expr.operator} ${args[1]})`;
    };
    let text = render(expression);
    const bounds = allowBounds ? this.bounds(expression) : undefined;
    if (bounds && dice > 0) {
      const range = `${bounds.min} to ${bounds.max}`;
      text = style === 'compact' && dice === 1 ? range : `${text} (${range})`;
    }
    return { expression, text, bounds, unresolved: [...new Set(unresolved)] };
  }
}
