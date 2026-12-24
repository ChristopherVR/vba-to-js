// The state of the writers that writing an expression changes, to write the expression again in
// another way: the lines it needs first, the names it took and what it reported.
import type { ExpressionWriter } from '../expressions';

/** Remembers the state now; the function given back returns to it. */
export function checkpoint(x: ExpressionWriter): () => void {
	const { proc, ctx } = x;
	const prelude = [...proc.prelude];
	const reported = ctx.bag.items.length;
	const temps = new Set(x.temps);
	const undo = [proc.mark(), ctx.mark(), ctx.comments.mark(), x.sub.lambdas.mark()];
	return () => {
		proc.prelude = prelude;
		ctx.bag.items.length = reported;
		x.temps.clear();
		for (const t of temps) x.temps.add(t);
		for (const back of undo) back();
	};
}
