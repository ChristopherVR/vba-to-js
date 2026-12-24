// The call of a method on an object. Office evaluates the arguments before it finds out that the
// object is Nothing, which matters when they run code.
import type { Expression } from 'vba-interpreter/lang';
import { array, assign, call, lit, rtCall, seq } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import type { Lowering } from '../lowering';
import { callsCode } from '../../../order/deferred';
import { isInert } from '../../../order/runs-code';

/**
 * Whether the object of a call is found only once its arguments, and a value to store, are there:
 * when one of them calls something (conformance case evaluation_order).
 */
export const objectLast = (
	L: Lowering,
	given: readonly (Expression | null | undefined)[],
): boolean => !L.ctx.module.basic && callsCode(L.ctx.bound, given);

/** `values` evaluated into a temporary in front of what `use` makes of it. */
export function evaluatedFirst(
	L: Lowering,
	values: JsExpr,
	use: (values: JsExpr) => JsExpr,
): JsExpr {
	const t = L.ctx.declare(L.ctx.temp('given'));
	return seq(assign(t, values), use(t));
}

/** The object of a late-bound call, evaluated after `args`: what it makes ends before them. */
export const foundLast = (
	L: Lowering,
	object: JsExpr,
	args: JsExpr,
	/** The value a property store gives, and `storeKinds`. */
	...stored: readonly JsExpr[]
): JsExpr => (L.ctx.lifetime ? rtCall('last', args, rtCall('mk'), object, ...stored) : object);

/** Which operands of a property store are Variants that calls give (`rt/store-order.ts`). */
export function storeKinds(
	L: Lowering,
	on: Expression | null | undefined,
	args: readonly (Expression | null | undefined)[],
	value: Expression | null | undefined,
): JsExpr {
	const gives = (e: Expression | null | undefined): boolean =>
		!!e && L.typeOf(e).kind === 'variant' && callsCode(L.ctx.bound, [e]);
	const bits = [on, value, ...args.slice(0, 28)].map(gives);
	return lit(bits.reduce((sum, bit, i) => (bit ? sum | (1 << i) : sum), 0));
}

/** `method(receiver, ...args)`, where `receiver` is `$.self(object)`, `$me` or null. */
export function callMethod(
	L: Lowering,
	method: JsExpr,
	receiver: JsExpr | null,
	args: readonly JsExpr[],
	sources: readonly (Expression | null | undefined)[],
	/** The last of `args` is the value a property is given. */
	stores = false,
): JsExpr {
	const object =
		receiver?.k === 'call' && receiver.callee.k === 'rt' && receiver.callee.member === 'self'
			? receiver.args[0]
			: undefined;
	if (object && objectLast(L, sources))
		return rtCall(
			'callLast',
			method,
			array([...args]),
			rtCall('mk'),
			object,
			stores ? storeKinds(L, null, sources.slice(0, -1), sources.at(-1)) : lit(-1),
		);
	// A conversion can fail too, which is then the error of the call.
	const inert = args.every((a) => a.k === 'lit' || a.k === 'id');
	if (object && !(inert && sources.every((e) => !e || isInert(L.ctx.bound, e))))
		return rtCall('callOn', method, object, array([...args]));
	return call(method, ...(receiver ? [receiver] : []), ...args);
}
