// Assignments to the variable whose array a `For Each` walks, or an element of whose array a
// procedure was given ByRef: VBA keeps the array locked meanwhile, and refuses a new value for the
// variable (error 10).
import type { Expression, ForEachStatement, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import type {
	BoundProcedure,
	BoundProgram,
	ParamSymbol,
	VariableSymbol,
} from 'vba-interpreter/semantic';
import { forEachStatement } from 'vba-interpreter/semantic';
import { exitsDo, isStored, rootOf } from '../order/left-loops';
import { isInert } from '../order/runs-code';
import { reachable } from './run-facts';

type Node = Statement | Expression;
type Holder = VariableSymbol | ParamSymbol;

const HOLDERS: ReadonlySet<string> = new Set(['variable', 'param', 'implicit', 'result']);

/** The variable or parameter `e` names, when it is a Variant (or, for a loop, a dynamic array). */
function holder(bound: BoundProgram, e: Expression | null, arrays = false): Holder | undefined {
	if (e?.kind !== 'Name' && !(e?.kind === 'MemberAccess' && isStored(bound, e))) return undefined;
	const b = bound.binding(e);
	if (!b || !('symbol' in b) || !HOLDERS.has(b.kind)) return undefined;
	const symbol = b.symbol as Holder;
	const { type } = symbol;
	return type.kind === 'variant' || (arrays && type.kind === 'array' && !type.fixed)
		? symbol
		: undefined;
}

/** The variable that has `e` as an element or field, reading whose subscripts runs nothing. */
function partOf(bound: BoundProgram, e: Expression): object | undefined {
	if (e.kind !== 'CallOrIndex' && e.kind !== 'MemberAccess') return undefined;
	if (bound.typeOf(e).kind !== 'variant' || !isStored(bound, e)) return undefined;
	const inert = (at: Expression | null): boolean =>
		at?.kind === 'CallOrIndex'
			? inert(at.target) && at.args.every((a) => !a.value || isInert(bound, a.value))
			: at?.kind !== 'MemberAccess' || inert(at.object);
	return inert(e) ? rootOf(bound, e) : undefined;
}

const JUMPS: ReadonlySet<string> = new Set(['GoSub', 'GoTo', 'OnGoTo', 'Return']);

const some = (body: readonly Statement[], test: (s: Statement) => boolean): boolean => {
	let found = false;
	forEachStatement(body, (s) => (found ||= test(s)));
	return found;
};

/**
 * What may run while the array is locked besides the body of the loop: a jump out of it keeps the
 * lock, and so does an error that a handler takes.
 */
function whileLocked(proc: BoundProcedure, loop: ForEachStatement): readonly Statement[] {
	const { body } = proc.declaration;
	if (some(loop.body, (s) => JUMPS.has(s.kind)) || exitsDo(loop.body)) return body;
	const handlers = new Set<string>();
	forEachStatement(body, (s) => {
		if (s.kind === 'OnError' && s.label) handlers.add(s.label.name.toLowerCase());
	});
	if (handlers.size === 0) return loop.body;
	if (some(body, (s) => s.kind === 'Resume' || s.kind === 'GoTo')) return body;
	// The handler goes on to the end of the procedure.
	const at = body.findIndex((s) => s.kind === 'Label' && handlers.has(s.label.name.toLowerCase()));
	return at < 0 ? body : [loop, ...body.slice(at)];
}

/** The `x = value`, `Set x = value` and `ReDim x(...)` that may run inside a loop over `x`. */
export function lockedStores(bound: BoundProgram): ReadonlySet<Node> {
	const out = new Set<Node>();
	const seen = new Set<object>();
	/** Notes the stores to `symbol` in `body`, and those of the procedures it is passed to. */
	const within = (body: readonly Statement[], symbol: Holder): void => {
		const visit = (n: Node): void => {
			if (n.kind === 'Assignment' && holder(bound, n.target, true) === symbol) {
				out.add(n);
			}
			if (n.kind === 'ReDim')
				for (const c of n.clauses) if (holder(bound, c.target) === symbol) out.add(c.target);
			const inv = n.kind === 'Call' || n.kind === 'CallOrIndex' ? bound.invocation(n) : undefined;
			const callee = inv?.kind === 'call' ? inv.group.reader : undefined;
			if (inv?.kind === 'call' && callee)
				inv.site.params.forEach((arg, i) => {
					const param = callee.params[i];
					if (!param || arg?.passing !== 'ref' || holder(bound, arg.expression, true) !== symbol)
						return;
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

	/** Notes the stores to elements and fields of `root`, one of which holds the array. */
	function parts(body: readonly Statement[], root: object): void {
		const visit = (n: Node): void => {
			if (n.kind === 'Assignment' && partOf(bound, n.target) === root) out.add(n);
			forEachChild(n as never, visit as never);
		};
		body.forEach(visit);
	}

	function locks(proc: BoundProcedure, loop: ForEachStatement): void {
		const part = partOf(bound, loop.collection);
		if (part) parts(whileLocked(proc, loop), part);
		const symbol = holder(bound, loop.collection, true);
		if (!symbol) return;
		// `unlocked` checks when it runs.
		within(whileLocked(proc, loop), symbol);
		if (!('scope' in symbol)) return;
		if (symbol.scope !== 'module' && symbol.scope !== 'instance') return;
		for (const callee of reachable(proc.facts.callees)) within(callee.declaration.body, symbol);
	}
}

/** The ByRef parameters given an element of an array in a Variant that gets another value then. */
export interface LentElements {
	readonly params: ReadonlySet<ParamSymbol>;
	readonly stores: ReadonlySet<Node>;
	/** Elements whose array is locked although only their value is given: to IIf, and to a Set. */
	readonly values: ReadonlySet<Expression>;
}

export function lentElements(bound: BoundProgram): LentElements {
	const params = new Set<ParamSymbol>();
	const stores = new Set<Node>();
	const values = new Set<Expression>();
	const classes = bound.modules.filter((m) => m.perInstance).flatMap((m) => m.procedures);
	/** The procedures that may run while the arguments and the body of a call do. */
	const running = (
		callee: BoundProcedure | null,
		args: readonly (Expression | null | undefined)[],
	) => {
		const start = new Set(callee ? [callee] : []);
		// Converting an argument to the type of its parameter is no part of that.
		const visit = (n: Expression, whole = false): void => {
			const { kind } = whole ? { kind: 'scalar' } : bound.typeOf(n);
			// The default member of an object, or a member of one that is not known.
			if (kind === 'object' || (kind === 'variant' && n.kind !== 'CallOrIndex'))
				for (const p of classes) start.add(p);
			const inv = n.kind === 'CallOrIndex' ? bound.invocation(n) : undefined;
			const b = n.kind === 'Name' || n.kind === 'MemberAccess' ? bound.binding(n) : undefined;
			const group = inv?.kind === 'call' ? inv.group : b?.kind === 'procedure' ? b.group : null;
			if (group?.reader) start.add(group.reader);
			forEachChild(n, (child) => visit(child as Expression));
		};
		for (const e of args) if (e) visit(e, true);
		return reachable(start);
	};
	/** Whether `e` is an element of the array in a Variant that gets another value meanwhile. */
	const locks = (
		e: Expression | null | undefined,
		callee: BoundProcedure | null,
		args: readonly (Expression | null | undefined)[],
	): boolean => {
		if (e?.kind !== 'CallOrIndex' || bound.invocation(e)?.kind !== 'dynamic') return false;
		const symbol = holder(bound, e.target);
		if (!symbol || !('scope' in symbol)) return false;
		if (symbol.scope !== 'module' && symbol.scope !== 'instance') return false;
		const own = new Set<Node>();
		for (const p of running(callee, args)) storesTo(bound, p.declaration.body, symbol, own);
		for (const store of own) stores.add(store);
		return own.size > 0;
	};
	const call = (n: Node): void => {
		forEachChild(n as never, call as never);
		if (n.kind === 'Assignment' && n.assignment === 'Set' && n.target.kind === 'CallOrIndex') {
			const indices = n.target.args.map((a) => a.value);
			if (bound.invocation(n.target)?.kind === 'call' && locks(n.value, null, indices))
				values.add(n.value);
			return;
		}
		const inv = n.kind === 'Call' || n.kind === 'CallOrIndex' ? bound.invocation(n) : undefined;
		if (inv?.kind === 'library' && inv.entry.name === 'IIf') {
			const given = inv.site.params.map((a) => a?.expression);
			// The arguments after it are worked out while it is lent.
			given.forEach((e, i) => {
				if (e && locks(e, null, given.slice(i + 1))) values.add(e);
			});
		}
		const callee = inv?.kind === 'call' ? inv.group.reader : undefined;
		if (inv?.kind !== 'call' || !callee) return;
		const args = [...inv.site.params.map((a) => a?.expression), ...inv.site.rest];
		inv.site.params.forEach((arg, i) => {
			const param = callee.params[i];
			if (param?.passing !== 'ByRef' || param.type.kind !== 'variant') return;
			if (locks(arg?.expression, callee, args)) params.add(param);
		});
	};
	for (const p of bound.procedures()) p.declaration.body.forEach(call);
	return { params, stores, values };
}

/** Adds the statements of `body` that give `symbol` another value. */
function storesTo(
	bound: BoundProgram,
	body: readonly Statement[],
	symbol: Holder,
	into: Set<Node>,
): void {
	const visit = (n: Node): void => {
		if (n.kind === 'Assignment' && holder(bound, n.target) === symbol) into.add(n);
		if (n.kind === 'ReDim')
			for (const c of n.clauses) if (holder(bound, c.target) === symbol) into.add(c.target);
		forEachChild(n as never, visit as never);
	};
	body.forEach(visit);
}
