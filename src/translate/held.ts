// What a statement has evaluated while it evaluates the rest, in a project with a Class_Terminate:
// in `Take list(0), Next()`, a Next that empties `list` would drop the last reference to the object
// on its way to Take. An argument before one that runs code, the object of a call whose arguments
// run code, and the array or record whose element or field is passed ByRef therefore live until
// the statement ends (`heldOperand`). Reading the default member of an object runs code, too. A variable that only this procedure can change needs nothing.
import type { Argument, Expression, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import {
	forEachStatement,
	type BoundProcedure,
	type CallSite,
	type Invocation,
} from 'vba-interpreter/semantic';
import { call, lit, type Expr } from '../ts/ast';
import { declaresDefault } from './concatenation';
import type { ExpressionTranslator } from './expressions';
import { callsOut, holdsObject } from './lifetime';

const VARIABLES: ReadonlySet<string> = new Set(['variable', 'param', 'implicit', 'result']);

type Sources = readonly (Expression | null | undefined)[];

/** Whether `value` is a call of the helper `name`. */
export const isHelper = (
	x: ExpressionTranslator,
	value: Expr,
	name: string,
): value is Extract<Expr, { kind: 'call' }> =>
	value.kind === 'call' &&
	value.callee.kind === 'id' &&
	x.ctx.imports.helperOf(value.callee.name) === name;

/** `value`, held until the statement ends, or until the ByVal `variant` it is given to has it. */
export const heldOperand = (x: ExpressionTranslator, value: Expr, variant = false): Expr =>
	isHeldOperand(x, value)
		? value
		: call(x.helper('heldOperand'), variant ? [value, lit('true')] : [value]);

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

/**
 * The objects made for a call in a statement that makes others: `Make(2).T` in
 * `Take Make(1), Make(2).T`. They terminate before those (`vbReceiver`).
 */
export function madeReceivers(x: ExpressionTranslator, p: BoundProcedure): Set<Expression> {
	const found = new Set<Expression>();
	const { bound } = x.ctx;
	const nested = new Set<object>();
	forEachStatement(p.declaration.body, (s) => void nested.add(s));
	const makes = (e: Expression): boolean => {
		if (e.kind === 'New') return true;
		const kind = e.kind === 'CallOrIndex' ? bound.invocation(e)?.kind : bound.binding(e)?.kind;
		return (kind === 'call' || kind === 'procedure') && x.typeOf(e).kind === 'object';
	};
	forEachStatement(p.declaration.body, (s) => {
		const receivers: Expression[] = [];
		let made = 0;
		const visit = (n: Expression, called = false): void => {
			if (!called && makes(n)) made++;
			if (n.kind === 'MemberAccess' && n.object && makes(n.object)) receivers.push(n.object);
			forEachChild(n, (child) =>
				visit(child as Expression, n.kind === 'CallOrIndex' && child === n.target),
			);
		};
		forEachChild(s, (child) => {
			if (!nested.has(child)) visit(child as Expression);
		});
		if (made > 1) for (const e of receivers) found.add(e);
	});
	return found;
}

class Operands {
	readonly found = new Set<Expression>();

	/** A class of the project declares a default member. */
	private readonly defaults: boolean;

	constructor(private readonly x: ExpressionTranslator) {
		this.defaults = declaresDefault(x.ctx.bound);
	}

	private get bound() {
		return this.x.ctx.bound;
	}

	visit(n: Expression | Statement): void {
		if (n.kind === 'Call') this.call(n.callee, n.args, this.bound.invocation(n));
		else if (n.kind === 'Assignment') this.store(n.target, n.value, n.assignment !== 'Set');
		else if (n.kind === 'CallOrIndex') this.call(n.target, n.args, this.bound.invocation(n));
		else if (n.kind === 'Binary') {
			// Both sides are evaluated, and then compared or read.
			if (this.runs(n.right, n.operator !== 'Is')) {
				this.hold(n.left);
				this.receivers(n.left);
			}
		} else if (n.kind === 'Print') {
			const items = n.items.map((i) => i.value);
			const last = items.map((e) => this.runs(e, true)).lastIndexOf(true);
			for (const e of items.slice(0, Math.max(0, last))) if (e) this.receivers(e);
		}
		forEachChild(n, (child) => this.visit(child as Expression | Statement));
	}

	/** Whether evaluating `e` runs code; with `converts`, what it gives is then read as a value. */
	private runs(e: Expression | null | undefined, converts = false): boolean {
		if (!e) return false;
		return callsOut(this.bound, e) || (converts && this.gives(e)) || this.readsWithin(e);
	}

	/** Whether `e` can give an object with a default member that a class of the project declares. */
	private gives(e: Expression): boolean {
		if (!this.defaults) return false;
		const type = this.x.typeOf(e);
		if (type.kind !== 'object') return type.kind === 'variant' && !e.kind.endsWith('Literal');
		return !type.classModule || !!this.bound.module(type.classModule)?.defaultMember;
	}

	/** Whether an operator, a library function or an index in `e` reads a default member. */
	private readsWithin(e: Expression): boolean {
		if (!this.defaults) return false;
		let found = false;
		const visit = (n: Expression): void => {
			if (n.kind === 'Binary' && n.operator !== 'Is')
				found ||= this.gives(n.left) || this.gives(n.right);
			else if (n.kind === 'Unary') found ||= this.gives(n.operand);
			else if (n.kind === 'CallOrIndex' && this.bound.invocation(n)?.kind !== 'call')
				found ||= n.args.some((a) => a.value && this.gives(a.value));
			if (!found) forEachChild(n, visit as never);
		};
		visit(e);
		return found;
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
		const params =
			site && invocation?.kind === 'call' ? invocation.group.reader?.params : undefined;
		// What a parameter of a simple type, an index or a library function is given is read.
		const runs = sources.map((e, i) =>
			this.runs(e, site && params ? params[i]?.type.kind === 'scalar' : true),
		);
		this.list(
			sources,
			byRef,
			runs,
			args.some((a) => a.name),
			!site,
		);
		// A library function reads its arguments once it has them all.
		if (invocation?.kind === 'library')
			sources.forEach(
				(e, i) => sources.slice(0, i).some((b) => b && this.gives(b)) && this.hold(e),
			);
		sources.forEach((e, i) => byRef[i] && this.lent(e, !site));
		if (runs.includes(true)) this.base(callee, invocation);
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
	private list(
		sources: Sources,
		byRef: readonly boolean[],
		runs: readonly boolean[],
		named: boolean,
		late: boolean,
	): void {
		let last = Math.max(0, runs.lastIndexOf(true));
		// Named arguments run in the order they are written.
		if (named && runs.includes(true)) last = sources.length;
		// The parameter that stands for a variable has what that holds when it is read.
		sources.slice(0, last).forEach((e, i) => {
			if (byRef[i] && this.stands(e, late)) return;
			this.hold(e);
			if (e) this.receivers(e);
		});
	}

	/**
	 * An object that a call or a Collection gave lives until the statement ends, also when only a
	 * member of it was read: `list(1).Name`. One that a variable or an element holds does not.
	 */
	private receivers(e: Expression): void {
		if (e.kind === 'MemberAccess' && e.object?.kind === 'CallOrIndex') {
			const kind = this.bound.invocation(e.object)?.kind;
			const item = kind === 'dynamic' && this.x.typeOf(e.object.target).kind === 'object';
			if (item || kind === 'call' || kind === 'member') this.hold(e.object);
		}
		forEachChild(e, (child) => this.receivers(child as Expression));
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

	private isElement(e: Expression): boolean {
		return e.kind === 'CallOrIndex' && this.bound.invocation(e)?.kind === 'dynamic';
	}

	/** `o.Member = value` and `o.Member(i) = value`: the object is evaluated first. */
	private store(target: Expression, value: Expression, isLet: boolean): void {
		if (target.kind === 'CallOrIndex') {
			const invocation = this.bound.invocation(target);
			const early = invocation?.kind === 'index' || invocation?.kind === 'call';
			if (this.runs(value, isLet)) {
				this.base(target.target, invocation);
				// What a late-bound store made for an index lives while it runs.
				if (!early)
					for (const { value: e } of target.args)
						if (e && !this.isElement(e) && !this.x.order.isPlace(e)) this.hold(e);
			}
			const reads = ({ value: e }: Argument) => !!e && (early ? this.runs(e, true) : this.gives(e));
			if (target.args.some(reads)) this.hold(value);
		} else if (target.kind === 'MemberAccess') {
			const kind = this.bound.binding(target)?.kind;
			if (kind === 'udtField') {
				if (this.runs(target.object)) this.hold(value);
			} else if ((kind === 'member' || kind === 'procedure') && this.runs(value, isLet))
				this.hold(target.object);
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
