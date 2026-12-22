// VBA's `&` as a TypeScript template, or the `Concat` helper where a template would lose a Null.
import type { BinaryExpression, Expression } from 'vba-interpreter/lang';
import { call, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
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
			parts.map((p) => textOperand(x, p)),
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
