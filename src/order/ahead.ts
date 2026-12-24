// What Office works out before a statement starts (conformance case arguments_ahead). An early-bound
// call has its arguments ready before anything else of the statement runs, when one that calls
// something is not the last operand it takes: `x = A() + F(B(), 1)` runs B, A, then F. An omitted
// argument is an operand, and so is a method's object, but only next to two parameters. Elements of
// a ParamArray, the items of Print and the condition of `Loop Until` run where they stand.
import { forEachChild, type Argument, type Expression, type Statement } from 'vba-interpreter/lang';
import type { BoundProgram, Invocation } from 'vba-interpreter/semantic';
import { callsCode, callsIn } from './deferred';
import { isCall } from './runs-code';

type Call = Extract<Invocation, { kind: 'call' | 'library' }>;

const isEarly = (inv: Invocation | undefined): inv is Call =>
	inv?.kind === 'call' || inv?.kind === 'library';

const valuesOf = (args: readonly Argument[]): Expression[] =>
	args.flatMap((a) => (a.value ? [a.value] : []));

/** `e` names a variable, or an element or field of one: it is passed itself. */
export type IsVariable = (e: Expression) => boolean;

class Finder {
	constructor(
		private readonly bound: BoundProgram,
		private readonly isVariable: IsVariable,
	) {}

	/** The arguments of a call that are ready before the statement starts. */
	early(target: Expression, inv: Call): readonly Expression[] {
		const { params } = inv.site;
		if (params.length < 2) return [];
		const b = this.bound.binding(target);
		const own = b?.kind === 'procedure' && b.receiver === 'object';
		return (own ? params : params.slice(0, -1)).flatMap((a) =>
			a?.expression ? [a.expression] : [],
		);
	}

	/** Collects in `out`, in order, the calls of `e` that run ahead. */
	find(e: Expression, out: Expression[]): void {
		if (!callsCode(this.bound, [e])) return;
		const inv = e.kind === 'CallOrIndex' ? this.bound.invocation(e) : undefined;
		if (e.kind !== 'CallOrIndex' || !isEarly(inv))
			return forEachChild(e, (child) => this.find(child as Expression, out));
		this.ready(this.early(e.target, inv), out);
		const done = new Set(out);
		for (const a of valuesOf(e.args)) if (!done.has(a)) this.find(a, out);
		this.find(e.target, out);
	}

	/** Collects the calls in arguments that are all ready ahead. */
	ready(args: readonly Expression[], out: Expression[]): void {
		for (const arg of args)
			for (const call of callsIn(this.bound, arg)) {
				if (!callsCode(this.bound, [call])) continue;
				const inner = out.length;
				this.find(call, out);
				// An element of an array is passed itself: only its subscripts can run ahead.
				if (!this.isVariable(call)) out.push(call);
				else if (out.length === inner && call.kind === 'CallOrIndex')
					this.ready(valuesOf(call.args), out);
			}
	}

	/** The calls of `e` in the order they run in otherwise. */
	private natural(e: Expression, out: Expression[]): void {
		if (!callsCode(this.bound, [e])) return;
		if (e.kind === 'CallOrIndex') {
			for (const a of valuesOf(e.args)) this.natural(a, out);
			this.natural(e.target, out);
		} else forEachChild(e, (child) => this.natural(child as Expression, out));
		if (isCall(this.bound, e)) out.push(e);
	}

	/** Whether running `ahead` first changes the order of anything in `roots`. */
	reorders(ahead: readonly Expression[], roots: readonly Expression[]): boolean {
		const list = (from: readonly Expression[]): Expression[] => {
			const out: Expression[] = [];
			for (const e of from) this.natural(e, out);
			return [...new Set(out)];
		};
		const usual = list(roots);
		return list(ahead).some((e, i) => usual[i] !== e);
	}
}

/** The calls, in order, that run before the rest of an expression evaluated on its own. */
export function aheadOf(
	bound: BoundProgram,
	e: Expression,
	isVariable: IsVariable,
): readonly Expression[] {
	if (!callsCode(bound, [e])) return [];
	const finder = new Finder(bound, isVariable);
	const ahead: Expression[] = [];
	finder.find(e, ahead);
	return finder.reorders(ahead, [e]) ? ahead : [];
}

/** The same for `target = value` and `Set target = value`. */
export function aheadOfStore(
	bound: BoundProgram,
	target: Expression,
	value: Expression,
	isVariable: IsVariable,
): readonly Expression[] {
	if (!callsCode(bound, [value, target])) return [];
	const finder = new Finder(bound, isVariable);
	const inv = target.kind === 'CallOrIndex' ? bound.invocation(target) : undefined;
	const property = target.kind === 'CallOrIndex' && inv?.kind === 'call' && !inv.indexResult;
	const args = property ? valuesOf(target.args) : [];
	const ahead: Expression[] = [];
	for (const e of property ? args : [target]) finder.find(e, ahead);
	finder.find(value, ahead);
	// The value is a Property Let's last argument: the others are ready ahead only if something is.
	if (property && ahead.length > 0) {
		const all: Expression[] = [];
		finder.ready(args, all);
		finder.find(value, all);
		return all;
	}
	return callsCode(bound, [target]) || finder.reorders(ahead, [value]) ? ahead : [];
}

/** The same for a call as a statement. */
export function aheadOfCall(
	bound: BoundProgram,
	s: Statement,
	callee: Expression,
	args: readonly Argument[],
	isVariable: IsVariable,
): readonly Expression[] {
	const given = valuesOf(args);
	if (!callsCode(bound, given)) return [];
	const finder = new Finder(bound, isVariable);
	const inv = bound.invocation(s);
	const found: Expression[] = [];
	if (isEarly(inv)) finder.ready(finder.early(callee, inv), found);
	const done = new Set(found);
	for (const e of given) if (!done.has(e)) finder.find(e, found);
	const ahead = [...new Set(found)];
	return finder.reorders(ahead, [...given, callee]) ? ahead : [];
}
