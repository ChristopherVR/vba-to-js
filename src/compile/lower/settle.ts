// How generated code takes a runtime result that may be a Promise.
import { assign, awaitExpr, call, cond, prop, rtCall, seq } from '../ir/build';
import type { JsExpr } from '../ir/nodes';
import type { ProcContext } from './context';
import { AWAIT_SLOT, GUARD } from './internal';

/**
 * A host call or anything else that may answer later: awaited in an async procedure (only when it
 * is a Promise), refused with error 51 in a synchronous one.
 */
export function settle(ctx: ProcContext, e: JsExpr): JsExpr {
	if (!ctx.isAsync) return rtCall('sy', e);
	return seq(
		assign(AWAIT_SLOT, e),
		cond(rtCall('isP', AWAIT_SLOT), awaitExpr(call(prop(GUARD, 'park'), AWAIT_SLOT)), AWAIT_SLOT),
	);
}
