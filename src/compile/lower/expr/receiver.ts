// The call of a method on an object. Office evaluates the arguments before it finds out that the
// object is Nothing, which matters when they run code.
import type { Expression } from 'vba-interpreter/lang';
import { array, call, rtCall } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import type { Lowering } from '../lowering';
import { isInert } from '../runs-code';

/** `method(receiver, ...args)`, where `receiver` is `$.self(object)`, `$me` or null. */
export function callMethod(
	L: Lowering,
	method: JsExpr,
	receiver: JsExpr | null,
	args: readonly JsExpr[],
	sources: readonly (Expression | null | undefined)[],
): JsExpr {
	const object =
		receiver?.k === 'call' && receiver.callee.k === 'rt' && receiver.callee.member === 'self'
			? receiver.args[0]
			: undefined;
	// A conversion can fail too, which is then the error of the call.
	const inert = args.every((a) => a.k === 'lit' || a.k === 'id');
	if (object && !(inert && sources.every((e) => !e || isInert(L.ctx.bound, e))))
		return rtCall('callOn', method, object, array([...args]));
	return call(method, ...(receiver ? [receiver] : []), ...args);
}
