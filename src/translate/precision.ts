import type { Expression } from 'vba-interpreter/lang';
import {
	currencyConversion,
	currencyExpression,
	doubleExpression,
	type DoublePlan,
	type StaticType,
} from 'vba-interpreter/semantic';
import { call, str, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { wideNumber } from './wide';

/** Keep typed intermediate values inside the plan. Every leaf is evaluated normally,
 * once, before the surrounding extended operation consumes it. */
export function extendedValue(x: ExpressionTranslator, e: Expression): Expr | undefined {
	if (e.kind !== 'Binary' && e.kind !== 'CallOrIndex') return;
	if (e.kind === 'Binary' && x.ctx.facts.doubles.fold(e) !== undefined) return;
	const currency = currencyConversion(x.ctx.bound, e);
	if (currency) return call(x.helper('intrinsicCCur'), [intermediate(x, currency)]);
	const plan = doubleExpression(x.ctx.bound, e);
	if (!plan) return;
	if (plan.kind === 'operand' && plan.currency)
		return call(x.helper('intrinsicCDbl'), [operand(x, plan.expression)]);
	return call(x.helper('finishDouble'), [intermediate(x, plan)]);
}

/** Do not first narrow a typed expression bound directly to Currency. */
export function currencyValue(
	x: ExpressionTranslator,
	e: Expression,
	target: StaticType,
): Expr | undefined {
	if (target.kind !== 'scalar' || target.name !== 'Currency') return;
	const plan = currencyExpression(x.ctx.bound, e);
	if (plan) return call(x.helper('finishCurrency'), [intermediate(x, plan)]);
}

function operand(x: ExpressionTranslator, e: Expression): Expr {
	const { type, expr } = x.value(e);
	return type.kind === 'scalar' && type.name === 'Currency'
		? call(x.helper('asNumericVariant'), [expr, str('Currency')])
		: expr;
}

/** An operand that is a Double: an operation on wide numbers gives one with its type, rounded here. */
function primitive(x: ExpressionTranslator, e: Expression): Expr {
	const { expr } = x.value(e);
	let inner = e;
	while (inner.kind === 'Paren') inner = inner.expression;
	const operation = inner.kind === 'Unary' || inner.kind === 'Binary';
	return operation && wideNumber(x.typeOf(inner)) && expr.kind === 'call'
		? call(x.helper('asDouble'), [expr])
		: expr;
}

function intermediate(x: ExpressionTranslator, plan: DoublePlan): Expr {
	const emit = (part: DoublePlan): Expr => {
		switch (part.kind) {
			case 'operand':
				if (part.currency) return call(x.helper('doubleOperand'), [operand(x, part.expression)]);
				return primitive(x, part.expression);
			case 'negate':
				return call(x.helper('negateDouble'), [emit(part.operand)]);
			case 'intrinsic':
				return call(x.helper('intrinsicDouble'), [str(part.name), emit(part.operand)]);
			case 'operation':
				return call(x.helper('extendedDouble'), [
					emit(part.left),
					str(part.operator),
					emit(part.right),
				]);
		}
	};
	return emit(plan);
}
