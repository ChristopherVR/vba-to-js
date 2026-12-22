// What a statement has evaluated while it evaluates the rest, in a project with a Class_Terminate:
// in `Take list(0), Next()`, a Next that empties `list` would drop the last reference to the object
// on its way to Take. An argument before one that runs code, the object of a call whose arguments
// run code, and the array or record whose element or field is passed ByRef therefore live until
// the statement ends (`heldOperand`). A variable that only this procedure can change needs nothing.
import type { Argument, Expression, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import type { BoundProcedure, CallSite, Invocation } from 'vba-interpreter/semantic';
import { call, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { callsOut, holdsObject } from './lifetime';

const VARIABLES: ReadonlySet<string> = new Set(['variable', 'param', 'implicit', 'result']);

type Sources = readonly (Expression | null | undefined)[];

/** `value`, held until the statement ends. */
export const heldOperand = (x: ExpressionTranslator, value: Expr): Expr =>
	isHeldOperand(x, value) ? value : call(x.helper('heldOperand'), [value]);

/** Whether something of the statement holds `value` already. */
export const isHeldOperand = (x: ExpressionTranslator, value: Expr): boolean =>
	value.kind === 'call' &&
	value.callee.kind === 'id' &&
	['heldOperand', 'heldObject', 'defaultForm'].includes(
		x.ctx.imports.helperOf(value.callee.name) ?? '',
	);

/** The operands of a procedure's statements to hold. */
export function heldOperands(x: ExpressionTranslator, p: BoundProcedure): Set<Expression> {
	const operands = new Operands(x);
	for (const s of p.declaration.body) operands.visit(s);
	return operands.found;
}

class Operands {
	readonly found = new Set<Expression>();

	constructor(private readonly x: ExpressionTranslator) {}

	private get bound() {
		return this.x.ctx.bound;
	}

	visit(n: Expression | Statement): void {
		if (n.kind === 'Call') this.call(n.callee, n.args, this.bound.invocation(n));
		else if (n.kind === 'Assignment') this.store(n.target, n.value);
		else if (n.kind === 'CallOrIndex') this.call(n.target, n.args, this.bound.invocation(n));
		forEachChild(n, (child) => this.visit(child as Expression | Statement));
	}

	private runs(e: Expression | null | undefined): boolean {
		return !!e && callsOut(this.bound, e);
	}

	private call(
		callee: Expression,
		args: readonly Argument[],
		invocation: Invocation | undefined,
	): void {
		const site =
			invocation && 'site' in invocation && !indexesResult(invocation)
				? (invocation.site as CallSite)
				: undefined;
		const sources = site
			? [...site.params.map((a) => a?.expression), ...site.rest]
			: args.map((a) => a.value);
		const byRef: boolean[] = site
			? [
					...site.params.map((a) => a?.passing === 'ref'),
					// A ParamArray that is written to stands for a field, too.
					...site.rest.map((e, i) => site.restPassing?.[i] === 'ref' || this.isField(e)),
				]
			: args.map((a) => !a.byVal && invocation?.kind === 'member');
		this.list(
			sources,
			byRef,
			args.some((a) => a.name),
			!site,
		);
		sources.forEach((e, i) => byRef[i] && this.lent(e, !site));
		if (sources.some((e) => this.runs(e))) this.base(callee, invocation);
	}

	/** What a call or an index is of, whose arguments (or the value stored) run code. */
	private base(callee: Expression, invocation: Invocation | undefined): void {
		// The elements of a declared array are reached once the rest has run.
		if (['library', 'declare', 'index'].includes(invocation?.kind ?? '')) return;
		const member =
			callee.kind === 'MemberAccess' &&
			(invocation?.kind === 'call' || invocation?.kind === 'member') &&
			!indexesResult(invocation);
		if (member) this.hold(callee.object);
		else if (invocation?.kind !== 'call' || indexesResult(invocation)) this.hold(callee);
	}

	/** The arguments that come before the last one that runs code. */
	private list(sources: Sources, byRef: readonly boolean[], named: boolean, late: boolean): void {
		let last = sources.length - 1;
		while (last > 0 && !this.runs(sources[last])) last--;
		// Named arguments run in the order they are written.
		if (named && sources.some((e) => this.runs(e))) last = sources.length;
		// The parameter that stands for a variable has what that holds when it is read.
		sources.slice(0, last).forEach((e, i) => !(byRef[i] && this.stands(e, late)) && this.hold(e));
	}

	private isField(e: Expression | null | undefined): boolean {
		return e?.kind === 'MemberAccess' && this.bound.binding(e)?.kind === 'udtField';
	}

	/** Whether a parameter given `e` ByRef stands for it: a variable, or what `lent` holds. */
	private stands(e: Expression | null | undefined, late: boolean): boolean {
		if (e?.kind === 'CallOrIndex') {
			const kind = this.bound.invocation(e)?.kind;
			return kind === 'index' || (kind === 'dynamic' && !late);
		}
		if (e?.kind !== 'Name' && e?.kind !== 'MemberAccess') return false;
		const kind = this.bound.binding(e)?.kind ?? '';
		return (kind === 'udtField' && !late) || VARIABLES.has(kind);
	}

	/**
	 * The array of an element, or the record of a field, that a parameter stands for. A `late`
	 * call passes the value of a field, and of an element of the array a Variant holds.
	 */
	private lent(e: Expression | null | undefined, late: boolean): void {
		if (!e || !holdsObject(this.x.typeOf(e)) || !this.stands(e, late)) return;
		if (e.kind === 'CallOrIndex') this.hold(e.target);
		else if (e.kind === 'MemberAccess' && this.isField(e)) this.hold(e.object);
	}

	/** `o.Member = value` and `o.Member(i) = value`: the object is evaluated first. */
	private store(target: Expression, value: Expression): void {
		if (target.kind === 'CallOrIndex') {
			const invocation = this.bound.invocation(target);
			if (this.runs(value)) this.base(target.target, invocation);
			// The value of an element of a declared array comes before the indices.
			if (invocation?.kind === 'index' && target.args.some((a) => this.runs(a.value)))
				this.hold(value);
		} else if (target.kind === 'MemberAccess' && this.runs(value)) {
			const kind = this.bound.binding(target)?.kind;
			if (kind === 'member' || kind === 'procedure') this.hold(target.object);
		}
	}

	private hold(e: Expression | null | undefined): void {
		if (e && holdsObject(this.x.typeOf(e)) && !this.kept(e)) this.found.add(e);
	}

	/** What nothing the statement runs can drop: a constant, or what a variable of this call holds. */
	private kept(e: Expression): boolean {
		if (e.kind === 'Paren') return this.kept(e.expression);
		if (e.kind === 'Me' || e.kind.endsWith('Literal')) return true;
		if (e.kind === 'CallOrIndex')
			return this.bound.invocation(e)?.kind === 'index' && this.kept(e.target);
		if (e.kind === 'MemberAccess')
			return this.bound.binding(e)?.kind === 'udtField' && (!e.object || this.kept(e.object));
		if (e.kind !== 'Name') return false;
		const b = this.bound.binding(e);
		const { cells } = this.x.ctx.facts;
		switch (b?.kind) {
			case 'variable':
				return b.symbol.scope === 'local' && !cells.has(b.symbol);
			case 'param':
				return b.symbol.passing === 'ByVal';
			case 'implicit':
			case 'result':
				return !cells.has(b.symbol);
			case 'procedure':
				return false;
			default:
				return this.x.calls.fromHost(e);
		}
	}
}

/** `F(1)` where F takes nothing: the arguments index what it returns. */
const indexesResult = (invocation: Invocation): boolean =>
	invocation.kind === 'call' && !!(invocation.indexResult || invocation.throughResult);
