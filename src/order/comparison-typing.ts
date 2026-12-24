// What a comparison of a Variant knows of its other operand. Excel reads text beside anything
// declared numeric as it does beside a numeric literal: numeric text as a number, any other text
// as greater than every number, without an error. A constant without a type counts as its value.
import type { Expression } from 'vba-interpreter/lang';
import type { BoundProgram } from 'vba-interpreter/semantic';
import { lengthArithmetic } from './declared-length';

/** `'boolean'`: a Variant beside a Boolean, whose text may be the name of one, or a number. */
export type Typing = ReturnType<BoundProgram['comparisonTyping']> | 'boolean';

/** The value of a constant declared without a type, else `e` itself. */
function meant(bound: BoundProgram, e: Expression, depth = 0): Expression {
	if (e.kind === 'Paren') return meant(bound, e.expression, depth);
	if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return e;
	const b = bound.binding(e);
	return b?.kind === 'const' && !b.symbol.type && depth < 32
		? meant(bound, b.symbol.value, depth + 1)
		: e;
}

/** `Len` of something declared: a number, although the library function gives a Variant. */
function isLength(bound: BoundProgram, e: Expression): boolean {
	if (lengthArithmetic(bound, e)) return true;
	const inv = e.kind === 'CallOrIndex' ? bound.invocation(e) : undefined;
	if (inv?.kind !== 'library' || !/^LenB?$/.test(inv.entry.name)) return false;
	const of = inv.site.params[0]?.expression;
	return !!of && bound.typeOf(of).kind === 'scalar';
}

/** What a Variant beside `e` goes by: a numeric type or Date, or a Boolean. */
function beside(bound: BoundProgram, e: Expression): 'literal' | 'boolean' | undefined {
	const type = bound.typeOf(e);
	if (type.kind !== 'scalar') return isLength(bound, e) ? 'literal' : undefined;
	return type.vt === 8 ? undefined : type.vt === 11 ? 'boolean' : 'literal';
}

export function typingOf(bound: BoundProgram, left: Expression, right: Expression): Typing {
	const l = meant(bound, left);
	const r = meant(bound, right);
	const typing = bound.comparisonTyping(l, r);
	const isUnknown = (e: Expression) => bound.typeOf(e).kind === 'variant' && !isLength(bound, e);
	const known = isUnknown(l) ? beside(bound, r) : isUnknown(r) ? beside(bound, l) : undefined;
	return known ?? typing;
}
