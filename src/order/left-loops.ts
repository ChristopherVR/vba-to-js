// What a `For Each` over an array leaves behind. Excel keeps the array locked until the loop comes
// to its end, `Exit For` leaves it, or the procedure ends: a GoTo, an error or an `Exit Do` out of
// the loop keeps the lock. The same loop started again lets go of a variable first, but it cannot
// take another copy of a value (error 10): it goes on with the elements of the old one.
import type { Expression, ForEachStatement, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import type { BoundProcedure, BoundProgram } from 'vba-interpreter/semantic';

type Node = Statement | Expression;

const NAMED: ReadonlySet<string> = new Set(['variable', 'param', 'result', 'implicit']);

/** Whether `e` is a variable, or a declared element or field of one, and not the copy of a value. */
export function isStored(bound: BoundProgram, e: Expression | null): boolean {
	if (!e) return true;
	if (e.kind === 'CallOrIndex')
		return bound.invocation(e)?.kind === 'index' && isStored(bound, e.target);
	if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return false;
	const kind = bound.binding(e)?.kind ?? '';
	if (kind === 'udtField') return e.kind === 'MemberAccess' && isStored(bound, e.object);
	// A field read through an object is a value, `Me.Items` too; `Module1.Items` is the variable.
	if (e.kind === 'MemberAccess' && (!e.object || bound.binding(e.object)?.kind !== 'module'))
		return false;
	return NAMED.has(kind);
}

/** Whether the loop walks a copy, which Excel cannot replace while it is locked. */
export const walksCopy = (bound: BoundProgram, e: Expression): boolean =>
	bound.typeOf(e).kind !== 'array' && !isStored(bound, e);

/** The variable an element or field belongs to. */
export function rootOf(bound: BoundProgram, e: Expression | null): object | undefined {
	let at = e;
	while (at?.kind === 'CallOrIndex' || (at?.kind === 'MemberAccess' && at.object)) {
		const b = at.kind === 'MemberAccess' ? bound.binding(at) : undefined;
		if (b && 'symbol' in b) return b.symbol;
		at = at.kind === 'CallOrIndex' ? at.target : at.object;
	}
	const b = at ? bound.binding(at) : undefined;
	return b && 'symbol' in b ? b.symbol : undefined;
}

/** The loops of `body` that go over an array, or something that can hold one. */
function arrayLoops(bound: BoundProgram, body: readonly Statement[]): Found[] {
	const out: Found[] = [];
	const visit = (n: Node, around: readonly Statement[]): void => {
		if (n.kind === 'ForEach') {
			const { kind } = bound.typeOf(n.collection);
			if (kind === 'array' || kind === 'variant') out.push({ loop: n, around });
		}
		const inner = LOOPS.has(n.kind) ? [...around, n as Statement] : around;
		forEachChild(n as never, (child) => visit(child as Node, inner));
	};
	for (const s of body) visit(s, []);
	return out;
}

interface Found {
	readonly loop: ForEachStatement;
	/** The loops around it, outermost first. */
	readonly around: readonly Statement[];
}

const LOOPS: ReadonlySet<string> = new Set(['For', 'ForEach', 'DoLoop', 'While']);

/** Whether `test` holds for a statement or an expression of `body`. */
function some(body: readonly Node[], test: (n: Node) => boolean): boolean {
	let found = false;
	const visit = (n: Node): void => {
		found ||= test(n);
		if (!found) forEachChild(n as never, visit as never);
	};
	body.forEach(visit);
	return found;
}

/** Whether a jump can leave the body; a GoSub comes back to it. */
export const jumpsOut = (body: readonly Statement[]): boolean =>
	some(body, (n) => n.kind === 'GoTo' || n.kind === 'Return' || (n.kind === 'OnGoTo' && !n.gosub));

/** Whether an `Exit Do` of the body belongs to a Do around the loop. */
export function exitsDo(body: readonly Statement[]): boolean {
	const leaves = (n: Node): boolean => {
		if (n.kind === 'Exit') return n.target === 'Do';
		if (n.kind === 'DoLoop') return false;
		let found = false;
		forEachChild(n as never, (child) => (found ||= leaves(child as Node)));
		return found;
	};
	return body.some(leaves);
}

/** Whether a statement of `body` gives the variable, or a part of it, another value. */
function replaces(bound: BoundProgram, body: readonly Statement[], root: object): boolean {
	const is = (e: Expression | null | undefined): boolean => !!e && rootOf(bound, e) === root;
	return some(body, (n) => {
		if (n.kind === 'Assignment') return is(n.target);
		if (n.kind === 'ReDim') return n.clauses.some((c) => is(c.target));
		if (n.kind === 'Erase') return n.targets.some(is);
		if (n.kind !== 'Call' && n.kind !== 'CallOrIndex') return false;
		const inv = bound.invocation(n);
		return (
			inv?.kind === 'call' && inv.site.params.some((a) => a?.passing === 'ref' && is(a.expression))
		);
	});
}

/**
 * Whether `proc` leaves such a loop by `Exit Do`, a jump or an error that a handler takes, and then
 * does something that the lock forbids. `handler` is what can run after such an error, `again`
 * whether that includes the loop itself.
 */
export function leavesLocked(
	bound: BoundProgram,
	proc: BoundProcedure,
	handler?: readonly Statement[],
	again = false,
): boolean {
	const { body } = proc.declaration;
	return arrayLoops(bound, body).some(({ loop, around }) => {
		const jumps = jumpsOut(loop.body);
		const exits = jumps || exitsDo(loop.body);
		if (!exits && !handler) return false;
		if (walksCopy(bound, loop.collection)) {
			if (jumps || again) {
				const start = loop.span.start.offset;
				if (around.length || some(body, (n) => n.kind === 'Label' && n.span.start.offset < start))
					return true;
			}
			return exits && around.map((l) => l.kind).lastIndexOf('DoLoop') > 0;
		}
		const root = rootOf(bound, loop.collection);
		if (!root) return false;
		if (replaces(bound, exits ? body : (handler ?? []), root)) return true;
		const shared = 'scope' in root && root.scope !== 'local';
		if (!shared) return false;
		const called = new Set(proc.facts.callees);
		for (const p of called) for (const callee of p.facts.callees) called.add(callee);
		return [...called].some((p) => replaces(bound, p.declaration.body, root));
	});
}
