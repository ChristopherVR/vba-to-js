// Assignments to the variable whose array a `For Each` walks: VBA keeps the array locked while the
// loop runs, and refuses a new value for the variable (error 10).
import type { Expression, ForEachStatement, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import type {
	BoundProcedure,
	BoundProgram,
	ParamSymbol,
	VariableSymbol,
} from 'vba-interpreter/semantic';
import { reachable } from './run-facts';

type Node = Statement | Expression;
type Holder = VariableSymbol | ParamSymbol;

/** The variable or parameter `e` names, when it is a Variant. */
function holder(bound: BoundProgram, e: Expression | null): Holder | undefined {
	if (e?.kind !== 'Name') return undefined;
	const b = bound.binding(e);
	if (b?.kind !== 'variable' && b?.kind !== 'param' && b?.kind !== 'implicit') return undefined;
	return b.symbol.type.kind === 'variant' ? b.symbol : undefined;
}

/** Whether a GoSub leaves `body` for a while. */
function jumpsOut(body: readonly Statement[]): boolean {
	let found = false;
	const visit = (n: Node): void => {
		found ||= n.kind === 'GoSub' || (n.kind === 'OnGoTo' && n.gosub);
		if (!found) forEachChild(n as never, visit as never);
	};
	body.forEach(visit);
	return found;
}

/** The `x = value`, `Set x = value` and `ReDim x(...)` that may run inside a loop over `x`. */
export function lockedStores(bound: BoundProgram): ReadonlySet<Node> {
	const out = new Set<Node>();
	const seen = new Set<object>();
	/** Notes the stores to `symbol` in `body`, and those of the procedures it is passed to. */
	const within = (body: readonly Statement[], symbol: Holder): void => {
		const visit = (n: Node): void => {
			if (n.kind === 'Assignment' && holder(bound, n.target) === symbol) out.add(n);
			if (n.kind === 'ReDim')
				for (const c of n.clauses) if (holder(bound, c.target) === symbol) out.add(c.target);
			const inv = n.kind === 'Call' || n.kind === 'CallOrIndex' ? bound.invocation(n) : undefined;
			const callee = inv?.kind === 'call' ? inv.group.reader : undefined;
			if (inv?.kind === 'call' && callee)
				inv.site.params.forEach((arg, i) => {
					const param = callee.params[i];
					if (!param || arg?.passing !== 'ref' || holder(bound, arg.expression) !== symbol) return;
					if (param.passing !== 'ByRef' || seen.has(param)) return;
					seen.add(param);
					within(callee.declaration.body, param);
				});
			forEachChild(n as never, visit as never);
		};
		for (const s of body) visit(s);
	};
	for (const proc of bound.procedures()) {
		const loop = (n: Node): void => {
			if (n.kind === 'ForEach') locks(proc, n);
			forEachChild(n as never, loop as never);
		};
		for (const s of proc.declaration.body) loop(s);
	}
	return out;

	function locks(proc: BoundProcedure, loop: ForEachStatement): void {
		const symbol = holder(bound, loop.collection);
		if (!symbol) return;
		// A GoSub of the body can go anywhere in the procedure; `unlocked` checks when it runs.
		within(jumpsOut(loop.body) ? proc.declaration.body : loop.body, symbol);
		if (!('scope' in symbol)) return;
		if (symbol.scope !== 'module' && symbol.scope !== 'instance') return;
		for (const callee of reachable(proc.facts.callees)) within(callee.declaration.body, symbol);
	}
}
