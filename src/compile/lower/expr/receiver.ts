// The object of a late-bound call. What is no object raises its error before the arguments run.
import type { Expression } from 'vba-interpreter/lang';
import { rtCall } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import type { Lowering } from '../lowering';

/** `object`, checked first when evaluating `args` can run code. */
export function checkedReceiver(
	L: Lowering,
	object: JsExpr,
	args: readonly (Expression | null)[],
): JsExpr {
	return args.every((e) => !e || isInert(L, e)) ? object : rtCall('recv', object);
}

/** A literal, or a variable whose reading creates no object. */
function isInert(L: Lowering, e: Expression): boolean {
	if (e.kind.endsWith('Literal')) return true;
	const b = e.kind === 'Name' ? L.ctx.bound.binding(e) : undefined;
	return (b?.kind === 'variable' && !b.symbol.isNew) || b?.kind === 'param';
}
