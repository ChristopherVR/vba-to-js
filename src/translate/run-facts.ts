// What running one procedure can do to another: an `Err` it finds set, and a variable it was given
// ByRef and reads after something set that variable by its own name.
import type { Expression, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import {
	forEachStatement,
	type BoundArgument,
	type BoundProcedure,
	type BoundProgram,
	type CallSite,
	type ParamSymbol,
	type VariableSymbol,
} from 'vba-interpreter/semantic';
import { rewritten } from './stable';

type Node = Statement | Expression;

function walkNode(node: Node, visit: (n: Node) => void): void {
	visit(node);
	forEachChild(node as never, ((n: Node) => walkNode(n, visit)) as never);
}

const visitAll = (body: readonly Statement[], visit: (n: Node) => void): void => {
	for (const s of body) walkNode(s, visit);
};

/** Whether the program makes a Collection of its own. */
export function usesCollections(bound: BoundProgram): boolean {
	const isCollection = (name: string | null) => !!name && /^(?:vba\.)?collection$/i.test(name);
	let found = bound.modules.some((m) =>
		[...m.variables, ...m.procedures.flatMap((p) => [...p.locals, ...p.statics])].some(
			({ type }) => type.kind === 'object' && isCollection(type.className),
		),
	);
	for (const p of bound.procedures())
		if (!found)
			visitAll(p.declaration.body, (n) => {
				found ||= n.kind === 'New' && isCollection(n.type.name);
			});
	return found;
}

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

/** A variable that outlives a call, or in it a field (`fields` leads there) or any element. */
export interface Place {
	readonly variable: VariableSymbol | ParamSymbol;
	readonly fields: string;
}

const outlives = (v: VariableSymbol | ParamSymbol): boolean =>
	'scope' in v && (v.scope === 'module' || v.scope === 'instance');

/** The place `e` names, of a variable that outlives a call or that `of` accepts. */
export function shared(
	bound: BoundProgram,
	e: Expression | null | undefined,
	of: (v: VariableSymbol | ParamSymbol) => boolean = outlives,
): Place | undefined {
	if (e?.kind === 'CallOrIndex')
		return bound.invocation(e)?.kind === 'index' ? shared(bound, e.target, of) : undefined;
	if (e?.kind !== 'Name' && e?.kind !== 'MemberAccess') return undefined;
	const b = bound.binding(e);
	if (b?.kind === 'udtField' && e.kind === 'MemberAccess') {
		const record = shared(bound, e.object ?? bound.withBlock(e)?.statement.object, of);
		return record && { ...record, fields: `${record.fields}${b.field.name.toLowerCase()}.` };
	}
	return (b?.kind === 'variable' || b?.kind === 'implicit' || b?.kind === 'param') && of(b.symbol)
		? { variable: b.symbol, fields: '' }
		: undefined;
}

/** Whether a store into one of two places can change the other. */
export const overlap = (a: Place | undefined, b: Place): boolean =>
	a?.variable === b.variable && (a.fields.startsWith(b.fields) || b.fields.startsWith(a.fields));

/** Every call in a procedure that the binder matched, with the procedure it runs. */
export function* calls(
	bound: BoundProgram,
	nodes: Iterable<Node>,
): Iterable<{ readonly site: CallSite; readonly callee: BoundProcedure }> {
	const found: Node[] = [];
	for (const node of nodes) walkNode(node, (n) => found.push(n));
	for (const n of found) {
		const inv = n.kind === 'Call' || n.kind === 'CallOrIndex' ? bound.invocation(n) : undefined;
		if (inv?.kind === 'call' && inv.group.reader)
			yield { site: inv.site, callee: inv.group.reader };
	}
}

/** What the arguments after the one at `i` evaluate; those of a ParamArray come last. */
const later = (site: CallSite, i: number): Expression[] =>
	[...site.params.map((a) => a?.expression), ...site.rest].slice(i + 1).filter((e) => !!e);

/**
 * `Show n, Advance(n)`: `Show` reads the variable after `Advance` changed it. Its parameter is a
 * reference where the one `Advance` has for `n` is: [of Show, of Advance]. In a ParamArray that
 * goes for `(n)` too, whose parentheses then say that it is a copy.
 */
export function changedArguments(bound: BoundProgram): [ParamSymbol, ParamSymbol][] {
	const out: [ParamSymbol, ParamSymbol][] = [];
	const named = (e: Expression | null | undefined) => shared(bound, e, () => true);
	const place = (arg: BoundArgument | null | undefined): Place | undefined =>
		arg?.passing === 'ref' ? named(arg.expression) : undefined;
	for (const proc of bound.procedures())
		for (const { site, callee } of calls(bound, proc.declaration.body))
			[...site.params, ...site.rest].forEach((arg, i) => {
				const param = callee.params[i] ?? callee.params.at(-1);
				let from: Place | undefined;
				if (i < site.params.length) from = place(arg as BoundArgument | null);
				else {
					const e = arg as Expression | null;
					from = named(e?.kind === 'Paren' ? e.expression : e);
				}
				if (!param || !from) return;
				for (const inner of calls(bound, later(site, i)))
					inner.site.params.forEach((given, k) => {
						const to = inner.callee.params[k];
						if (to && overlap(place(given), from)) out.push([param, to]);
					});
			});
	return out;
}

/**
 * ByRef parameters their procedure only reads, but after something it runs has set the variable,
 * the field or the element of a caller (or a later argument has, before the call): `Show gTotal`,
 * where `Show n` calls a procedure that adds to `gTotal` and then reads `n`.
 */
export function aliasedParams(bound: BoundProgram): ReadonlySet<ParamSymbol> {
	const given = new Map<ParamSymbol, Place[]>();
	const writers = new Map<Place['variable'], { place: Place; proc: BoundProcedure }[]>();
	const owners = new Map<ParamSymbol, BoundProcedure>();
	/** What runs after an argument and before the call: [parameter, place, procedures]. */
	const between: [ParamSymbol, Place, Set<BoundProcedure>][] = [];
	for (const proc of bound.procedures())
		visitAll(proc.declaration.body, (n) => {
			const written = n.kind === 'Assignment' ? [n.target] : rewritten(n as Statement);
			for (const target of written) {
				const place = shared(bound, target);
				if (!place) continue;
				const known = writers.get(place.variable) ?? [];
				if (!known.length) writers.set(place.variable, known);
				known.push({ place, proc });
			}
			const inv = n.kind === 'Call' || n.kind === 'CallOrIndex' ? bound.invocation(n) : undefined;
			const callee = inv?.kind === 'call' ? inv.group.reader : undefined;
			if (inv?.kind !== 'call' || !callee) return;
			inv.site.params.forEach((arg, i) => {
				const param = callee.params[i];
				const place = arg?.passing === 'ref' ? shared(bound, arg.expression) : undefined;
				if (!param || !place || param.passing !== 'ByRef' || param.paramArray) return;
				if (param.type.kind === 'array' || param.type.kind === 'udt') return;
				const places = given.get(param) ?? [];
				if (!places.some((p) => p.variable === place.variable && p.fields === place.fields))
					given.set(param, [...places, place]);
				owners.set(param, callee);
				const run = [...calls(bound, later(inv.site, i))].map((c) => c.callee);
				if (run.length) between.push([param, place, reachable(run)]);
			});
		});
	const out = new Set<ParamSymbol>();
	for (const [param, place, run] of between)
		if (writers.get(place.variable)?.some((w) => run.has(w.proc) && overlap(w.place, place)))
			out.add(param);
	for (const [param, places] of given)
		for (const place of places) {
			const same = writers.get(place.variable) ?? [];
			const set = new Set(same.flatMap((w) => (overlap(w.place, place) ? [w.proc] : [])));
			if (set.size && readsAfter(bound, owners.get(param)!, param, place, set)) out.add(param);
		}
	return out;
}

/** Whether `proc` reads `param` after a statement that sets `place`, or in a loop with one. */
function readsAfter(
	bound: BoundProgram,
	proc: BoundProcedure,
	param: ParamSymbol,
	place: Place,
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
			written.some((target) => overlap(shared(bound, target), place)) ||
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
