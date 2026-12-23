// What running one procedure can do to another: an `Err` it finds set, and a variable it was given
// ByRef and reads after something set that variable by its own name.
import type { Expression, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import {
	forEachStatement,
	type BoundProcedure,
	type BoundProgram,
	type ParamSymbol,
	type VariableSymbol,
} from 'vba-interpreter/semantic';
import { rewritten } from './stable';

type Node = Statement | Expression;

const visitAll = (body: readonly Statement[], visit: (n: Node) => void): void => {
	const all = (n: Node): void => {
		visit(n);
		forEachChild(n as never, all as never);
	};
	for (const s of body) all(s);
};

/** The procedures that `start` can run, and `start` themselves. */
export function reachable(start: Iterable<BoundProcedure>): Set<BoundProcedure> {
	const out = new Set(start);
	for (const p of out) for (const callee of p.facts.callees) out.add(callee);
	return out;
}

/**
 * The procedures that may start with an error in `Err`: one that handles errors calls them, by name
 * or in a way that does not say which procedure of a class runs.
 */
export function inheritsErr(bound: BoundProgram): ReadonlySet<BoundProcedure> {
	const callees = new Set<BoundProcedure>();
	for (const p of bound.procedures()) {
		let handles = false;
		forEachStatement(p.declaration.body, (s) => (handles ||= s.kind === 'OnError'));
		if (!handles) continue;
		for (const callee of p.facts.callees) callees.add(callee);
		if (p.facts.dynamic || p.facts.implicitCalls || p.facts.raisesEvents)
			for (const m of bound.modules) if (m.perInstance) m.procedures.forEach((q) => callees.add(q));
	}
	return reachable(callees);
}

/** The variable that outlives a call, which `e` names. */
function shared(bound: BoundProgram, e: Expression | null | undefined): VariableSymbol | undefined {
	if (e?.kind !== 'Name' && e?.kind !== 'MemberAccess') return undefined;
	const b = bound.binding(e);
	return b?.kind === 'variable' && (b.symbol.scope === 'module' || b.symbol.scope === 'instance')
		? b.symbol
		: undefined;
}

/**
 * ByRef parameters their procedure only reads, but after something it runs has set the variable of
 * a caller: `Show gTotal`, where `Show n` calls a procedure that adds to `gTotal` and then reads `n`.
 */
export function aliasedParams(bound: BoundProgram): ReadonlySet<ParamSymbol> {
	const given = new Map<ParamSymbol, Set<VariableSymbol>>();
	const writers = new Map<VariableSymbol, Set<BoundProcedure>>();
	const owners = new Map<ParamSymbol, BoundProcedure>();
	for (const proc of bound.procedures())
		visitAll(proc.declaration.body, (n) => {
			const written = n.kind === 'Assignment' ? [n.target] : rewritten(n as Statement);
			for (const target of written) {
				const variable = shared(bound, target);
				if (variable) writers.set(variable, (writers.get(variable) ?? new Set()).add(proc));
			}
			const inv = n.kind === 'Call' || n.kind === 'CallOrIndex' ? bound.invocation(n) : undefined;
			const callee = inv?.kind === 'call' ? inv.group.reader : undefined;
			if (inv?.kind !== 'call' || !callee) return;
			inv.site.params.forEach((arg, i) => {
				const param = callee.params[i];
				const variable = arg?.passing === 'ref' ? shared(bound, arg.expression) : undefined;
				if (!param || !variable || param.passing !== 'ByRef' || param.paramArray) return;
				if (param.type.kind === 'array' || param.type.kind === 'udt') return;
				given.set(param, (given.get(param) ?? new Set()).add(variable));
				owners.set(param, callee);
			});
		});
	const out = new Set<ParamSymbol>();
	for (const [param, variables] of given)
		for (const variable of variables) {
			const set = writers.get(variable);
			if (set && readsAfter(bound, owners.get(param)!, param, variable, set)) out.add(param);
		}
	return out;
}

/** Whether `proc` reads `param` after a statement that sets `variable`, or in a loop with one. */
function readsAfter(
	bound: BoundProgram,
	proc: BoundProcedure,
	param: ParamSymbol,
	variable: VariableSymbol,
	writers: ReadonlySet<BoundProcedure>,
): boolean {
	const reaches = new Map<BoundProcedure, boolean>();
	const sets = (p: BoundProcedure | undefined): boolean => {
		if (!p) return false;
		if (!reaches.has(p))
			reaches.set(
				p,
				[...reachable([p])].some((q) => writers.has(q)),
			);
		return reaches.get(p) === true;
	};
	let from = Infinity;
	let last = -1;
	const loops: (readonly [start: number, end: number])[] = [];
	const at: number[] = [];
	visitAll(proc.declaration.body, (n) => {
		const { start, end } = n.span;
		if (['For', 'ForEach', 'Do', 'While'].includes(n.kind)) loops.push([start.offset, end.offset]);
		const written = n.kind === 'Assignment' ? [n.target] : rewritten(n as Statement);
		const b =
			n.kind === 'Name' || n.kind === 'MemberAccess' ? bound.binding(n as Expression) : undefined;
		const inv = n.kind === 'Call' || n.kind === 'CallOrIndex' ? bound.invocation(n) : undefined;
		const group = b?.kind === 'procedure' ? b.group : inv?.kind === 'call' ? inv.group : undefined;
		if (
			written.some((target) => shared(bound, target) === variable) ||
			(group && [group.reader, group.let, group.set].some((p) => sets(p ?? undefined)))
		) {
			at.push(start.offset);
			// What the statement itself reads comes before what it sets.
			from = Math.min(from, end.offset);
		}
		if (b?.kind === 'param' && b.symbol === param) last = Math.max(last, start.offset);
	});
	if (last < 0 || from === Infinity) return false;
	// In a loop, what comes before the write runs again after it.
	const inLoop = loops.some(
		([start, end]) => at.some((w) => w >= start && w < end) && last >= start,
	);
	return last >= from || inLoop;
}
