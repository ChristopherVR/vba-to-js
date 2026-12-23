// The object of a late-bound call. What is no object raises its error before the arguments run.
import type { Expression } from 'vba-interpreter/lang';
import { rtCall } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import type { Lowering } from '../lowering';
import { isInert } from '../runs-code';

/** `object`, checked first when evaluating `args` can run code. */
export function checkedReceiver(
	L: Lowering,
	object: JsExpr,
	args: readonly (Expression | null)[],
): JsExpr {
	return args.every((e) => !e || isInert(L.ctx.bound, e)) ? object : rtCall('recv', object);
}
