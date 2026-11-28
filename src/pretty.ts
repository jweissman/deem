import type * as ohm from 'ohm-js';

/* eslint-disable max-params -- Ohm action arity is fixed by grammar rule arity. */

export const prettyActions: ohm.ActionDict<string> = {
  Exp(exp) { return exp.pretty as string; },
  NullishExp_coalesce(left, _, right) { return `${left.pretty} ?? ${right.pretty}`; },
  LogExp_and(left, _, right) { return `${left.pretty} && ${right.pretty}`; },
  LogExp_or(left, _, right) { return `${left.pretty} || ${right.pretty}`; },
  LogExp_not(_not, exp) { return `!${exp.pretty}`; },
  TernaryExp_ternary(cond, _q, yes, _c, no) { return `${cond.pretty} ? ${yes.pretty} : ${no.pretty}`; },
  CompExp_lt(left, _, right) { return `${left.pretty} < ${right.pretty}`; },
  CompExp_gt(left, _, right) { return `${left.pretty} > ${right.pretty}`; },
  CompExp_lte(left, _, right) { return `${left.pretty} <= ${right.pretty}`; },
  CompExp_gte(left, _, right) { return `${left.pretty} >= ${right.pretty}`; },
  CompExp_eq(left, _, right) { return `${left.pretty} == ${right.pretty}`; },
  CompExp_neq(left, _, right) { return `${left.pretty} != ${right.pretty}`; },
  CompExp_in(left, _, right) { return `${left.pretty} in ${right.pretty}`; },
  CompExp_notIn(left, _not, _in, right) { return `${left.pretty} not in ${right.pretty}`; },
  AddExp_plus(left, _, right) { return `${left.pretty} + ${right.pretty}`; },
  AddExp_minus(left, _, right) { return `${left.pretty} - ${right.pretty}`; },
  MulExp_times(left, _, right) { return `${left.pretty} * ${right.pretty}`; },
  MulExp_divide(left, _, right) { return `${left.pretty} / ${right.pretty}`; },
  ExpExp_power(left, _, right) { return `${left.pretty} ^ ${right.pretty}`; },
  PriExp_paren(_open, exp, _close) { return `(${exp.pretty})`; },
  PriExp_pos(_plus, exp) { return `+${exp.pretty}`; },
  PriExp_neg(_minus, exp) { return `-${exp.pretty}`; },
  PriExp_property(base, _dot, key) { return `${base.pretty}.${key.sourceString}`; },
  PriExp_optionalProperty(base, _dot, key) { return `${base.pretty}?.${key.sourceString}`; },
  PriExp_index(base, _open, key, _close) { return `${base.pretty}[${key.pretty}]`; },
  PriExp_optionalIndex(base, _dot, _open, key, _close) { return `${base.pretty}?.[${key.pretty}]`; },
  ArrayLiteral(_open, list, _close) {
    return `[${list.asIteration().children.map(child => child.pretty as string).join(', ')}]`;
  },
  ArrayElement_spread(_dots, value) { return `...${value.pretty}`; },
  ArrayElement_value(value) { return value.pretty as string; },
  ObjectLiteral(_open, list, _close) {
    return `{${list.asIteration().children.map(entry => entry.pretty as string).join(', ')}}`;
  },
  ObjectEntry_spread(_dots, value) { return `...${value.pretty}`; },
  ObjectEntry_property(key, _colon, value) { return `${key.sourceString}: ${value.pretty}`; },
  FunctionCall(ident, _open, argList, _close) {
    const args = argList.children.map(arg => arg.pretty as string).flat();
    return `${ident.pretty as string}(${args.join(', ')})`;
  },
  ArgList(first, _comma, rest) {
    return [first.pretty as string, ...rest.children.map(arg => arg.pretty as string)].join(', ');
  },
  bool(_val) { return this.sourceString; },
  number(_num) { return this.sourceString; },
  nihil(_val) { return 'nihil'; },
  ident(_initial, _rest) { return this.sourceString; },
  strlit_double_quote(_open, chars, _close) { return `"${chars.sourceString}"`; },
  strlit_single_quote(_open, chars, _close) { return `'${chars.sourceString}'`; },
  dice_multi(count, _d, sides) { return `${count.sourceString}d${sides.sourceString}`; },
  dice_single(_d, sides) { return `d${sides.sourceString}`; },
};
