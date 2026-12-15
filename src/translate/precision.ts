import type { Expression } from 'vba-interpreter/lang';
import { doubleExpression, type DoublePlan } from 'vba-interpreter/semantic';
import { call, str, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';

/** Keep typed intermediate values inside the plan. Every leaf is evaluated normally,
 * once, before the surrounding extended operation consumes it. */
export function extendedValue(x: ExpressionTranslator, e: Expression): Expr | undefined {
	if (e.kind !== 'Binary' && e.kind !== 'CallOrIndex') return;
	if (e.kind === 'Binary' && x.ctx.facts.doubles.fold(e) !== undefined) return;
	const plan = doubleExpression(x.ctx.bound, e);
	if (!plan) return;
	const emit = (part: DoublePlan): Expr => {
		switch (part.kind) {
			case 'operand':
				return x.value(part.expression).expr;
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
	return call(x.helper('finishDouble'), [emit(plan)]);
}
