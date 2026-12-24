// When the operands of arithmetic that are objects give their values.
import type { Expression } from 'vba-interpreter/lang';
import { call, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { callsOut } from './lifetime';

/**
 * An operand of arithmetic. An object variable gives its value before the right side runs, and
 * before a Variant is asked for its own; an object in a Variant gives it once both are there.
 */
export function operandValue(
	x: ExpressionTranslator,
	value: Expr,
	e: Expression,
	other: Expression,
	left: boolean,
): Expr {
	if (x.typeOf(e).kind !== 'object' || e.kind === 'NothingLiteral') return value;
	const early = left && callsOut(x.ctx.bound, other);
	return early || x.typeOf(other).kind === 'variant' ? call(x.helper('asVariant'), [value]) : value;
}
