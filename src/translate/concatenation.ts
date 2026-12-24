// VBA's `&` as a TypeScript template, or the `Concat` helper where a template would lose a Null.
import type { BinaryExpression, Expression } from 'vba-interpreter/lang';
import type { BoundProgram } from 'vba-interpreter/semantic';
import { call, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { callsOut } from './lifetime';
import { mayBeNull } from './nullable';
import { textOperand } from './numeric-variant';

/** `a & b & c`: keep Null and binary strings out of JS template literals. */
export function concatenation(x: ExpressionTranslator, e: BinaryExpression): Expr {
	const parts: Expression[] = [];
	const flatten = (n: Expression): void => {
		if (n.kind === 'Binary' && n.operator === '&') {
			flatten(n.left);
			flatten(n.right);
		} else parts.push(n);
	};
	flatten(e);
	const values = parts.map((p) => x.value(p));
	if (
		x.ctx.facts.usesByteStrings ||
		values.some((v) => v.cat === 'variant' || v.cat === 'object' || v.cat === 'array') ||
		parts.some((p) => mayBeNull(x.ctx.bound, p))
	) {
		return call(
			x.helper('Concat'),
			parts.map((p, i) => {
				const value = textOperand(x, p);
				const early = readEarly(x, value, p, parts.slice(i + 1));
				// An object in a Variant is read with the operator, before what follows that.
				const reads =
					early === value &&
					x.typeOf(p).kind === 'variant' &&
					!p.kind.endsWith('Literal') &&
					declaresDefault(x.ctx.bound) &&
					!(i === 0 && parts[1] && callsOut(x.ctx.bound, parts[1])) &&
					parts.slice(Math.max(i + 1, 2)).some((other) => callsOut(x.ctx.bound, other));
				return reads ? call(x.helper('asVariant'), [value]) : early;
			}),
		);
	}
	const text = values.map((v, i) =>
		v.cat === 'string' || v.cat === 'int'
			? v.expr
			: call(x.helper('asString'), [textOperand(x, parts[i] as Expression)]),
	);
	const [left, right] = text;
	// Plain template text would merge two literals or drop an empty operand.
	// Keep those operands explicit so reversing the result can reconstruct the &.
	if (
		left &&
		right &&
		text.length === 2 &&
		((left.kind === 'str' && (left.value === '' || right.kind === 'str')) ||
			(right.kind === 'str' && right.value === ''))
	) {
		return { kind: 'template', parts: [left, right] };
	}
	const template: (string | Expr)[] = [];
	for (const t of text) {
		if (t.kind === 'str') template.push(t.value);
		else template.push(t);
	}
	return { kind: 'template', parts: mergeText(template) };
}

/**
 * `value`, translated from `e`, with its default member read here when one of the operands after it
 * runs code: `asVariant(cell) + Total()`. A Variant counts where a class of the project has a
 * default member.
 */
export function readEarly(
	x: ExpressionTranslator,
	value: Expr,
	e: Expression,
	rest: readonly (Expression | null | undefined)[],
): Expr {
	const { bound } = x.ctx;
	const type = x.typeOf(e);
	return type.kind === 'object' && rest.some((other) => other && callsOut(bound, other))
		? call(x.helper('asVariant'), [value])
		: value;
}

/** Whether a class of the project declares a default member. */
export const declaresDefault = (bound: BoundProgram): boolean =>
	bound.modules.some((m) => m.perInstance && m.defaultMember);

/** Joins adjacent text parts of a template. */
function mergeText(parts: (string | Expr)[]): (string | Expr)[] {
	const out: (string | Expr)[] = [];
	for (const p of parts) {
		const last = out[out.length - 1];
		if (typeof p === 'string' && typeof last === 'string') out[out.length - 1] = last + p;
		else out.push(p);
	}
	return out;
}
