// The order Office evaluates a statement in (conformance cases arguments_ahead and
// evaluation_order), where the TypeScript would show another: `Take n, Next()` passes the `n` that
// Next left behind, and is written `vbFirst(Next(), (next) => Take(n, next))`.
import { FOLLOWS } from '../order/deferred';
import { forEachChild, type Argument, type Expression, type Statement } from 'vba-interpreter/lang';

import type { ParamSymbol, VariableSymbol } from 'vba-interpreter/semantic';
import { aheadOf, aheadOfCall, aheadOfStore } from '../order/ahead';
import { isCall, isInert } from '../order/runs-code';
import { call, id, type Expr, type Stmt } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { calledBeforeConversions } from './conversions';
import { callsOut } from './lifetime';
import { divides, Sequence, type Forms } from './sequence';
import { withName } from './stable';
import { checksOrder } from './value-first';

type MemberAccess = Extract<Expression, { kind: 'MemberAccess' }>;

/** Adds the parts of what is translated to a sequence. */
type Fill = (sequence: Sequence, office: boolean) => void;

export class OrderTranslator implements Forms {
	/** The parts evaluated already, with the names of their values. */
	private readonly done = new Map<Expression, string>();

	constructor(private readonly x: ExpressionTranslator) {}

	private get bound() {
		return this.x.ctx.bound;
	}

	/** The value of `e` where it was evaluated before. */
	result(e: Expression): Expr | undefined {
		const name = this.done.size === 0 ? undefined : this.done.get(e);
		return name === undefined ? undefined : id(name);
	}

	/**
	 * An expression evaluated on its own: a condition, a bound, the value of a result. The test of
	 * `Loop Until` runs nothing `ahead`.
	 */
	alone(e: Expression, work: () => Expr, ahead = true): Expr {
		return this.around((s, office) => {
			if (office && ahead) for (const c of aheadOf(this.bound, e, (v) => this.isPlace(v))) s.add(c);
			s.add(e);
		}, work);
	}

	/** A statement; the parts of `s` that run first are evaluated in front of it. */
	statement(s: Statement, work: () => Stmt[]): Stmt[] {
		const fill = this.filled(s);
		const first = fill ? this.first(fill) : [];
		if (first.length === 0) return work();
		let out: Stmt[] = [];
		const { target } = s.kind === 'Assignment' ? s : { target: null };
		const inValue = !!target && first.every((e) => !within(target, e));
		const whole = this.after(first, () => {
			out = work();
			const [only] = out;
			if (out.length !== 1 || only?.kind !== 'expr') return id('undefined');
			const { expr } = only;
			return inValue && expr.kind === 'assign' && expr.target.kind === 'id' ? expr.value : expr;
		});
		const [only] = out;
		if (out.length !== 1 || only?.kind !== 'expr') return work();
		const { expr } = only;
		const plain = inValue && expr.kind === 'assign' && expr.target.kind === 'id';
		return [{ ...only, expr: plain ? { ...expr, value: whole } : whole }];
	}

	/** What a statement evaluates, or undefined for one that is not a single expression. */
	private filled(s: Statement): Fill | undefined {
		const place = (v: Expression) => this.isPlace(v);
		switch (s.kind) {
			case 'Assignment': {
				const { target, value } = s;
				const inv = target.kind === 'CallOrIndex' ? this.bound.invocation(target) : undefined;
				const property = target.kind === 'CallOrIndex' && inv?.kind !== 'index';
				return (q, office) => {
					if (office) for (const c of aheadOfStore(this.bound, target, value, place)) q.add(c);
					const args = property ? target.args.map((a) => a.value) : [];
					if (property && !office) {
						// `vbStoreProperty(value, (next) => o.let_P(i, next))`.
						if (inv?.kind === 'call' && !inv.indexResult) q.add(value);
						return void q.call(target, target.target, target.args).add(value);
					}
					// The variables among the indexes of a Variant are read after the value.
					const running = args.filter((e) => e && !isInert(this.bound, e));
					const early = inv?.kind === 'call';
					if (!early) for (const e of running) q.add(e);
					const found = property ? [] : this.targetParts(target);
					// JavaScript finds an object before the value it is given.
					const object = !office && this.isProperty(target);
					const put = (e: Expression) => (this.mayFail(e) ? q.place(e) : q.add(e));
					if (object) for (const e of found) put(e);
					q.add(value);
					if (early)
						q.list([...args.map((source) => ({ source, reads: 'late' as const })), FOLLOWS]);
					if (property) for (const e of subscriptsOf(target)) q.add(e);
					if (property && target.kind === 'CallOrIndex') q.object(target);
					if (!object) for (const e of office ? found : inwards(found)) put(e);
				};
			}
			case 'Call':
				return (q, office) => {
					if (office) for (const c of aheadOfCall(this.bound, s, s.callee, s.args, place)) q.add(c);
					this.called(q, s, s.callee, s.args);
				};
			case 'Print':
			case 'Write':
				return (q) => {
					const items = s.items.filter((i) => i.form !== 'spc' && i.form !== 'tab');
					q.list(
						items.map((i) => ({ source: i.value, reads: 'late' as const })),
						'printed',
					);
				};
			default:
				return undefined;
		}
	}

	private isProperty(target: Expression): boolean {
		if (target.kind !== 'MemberAccess' || !target.object) return false;
		return ['member', 'procedure', 'variable'].includes(this.bound.binding(target)?.kind ?? '');
	}

	/**
	 * What finding the place of a store evaluates, in Office's order: the indexes of the last list
	 * come first, and an object, or a place that may not be there, after them.
	 */
	private targetParts(target: Expression): Expression[] {
		if (this.isProperty(target)) return [(target as MemberAccess).object as Expression];
		const out: Expression[] = [];
		for (let at: Expression | null = target; at;) {
			if (at.kind === 'CallOrIndex') {
				for (const a of at.args) if (a.value) out.push(a.value);
				at = at.target;
				if (at.kind !== 'Name') out.push(at);
			} else at = at.kind === 'MemberAccess' ? at.object : null;
		}
		return out;
	}

	private called(q: Sequence, s: Statement, callee: Expression, args: readonly Argument[]): void {
		q.call(s as never, callee, args);
	}

	private around(fill: Fill, work: () => Expr): Expr {
		return this.after(this.first(fill), work);
	}

	/** The parts that have to be evaluated before the rest for the order to be Office's. */
	private first(fill: Fill): Expression[] {
		if (!this.x.proc || this.x.ctx.module.basic) return [];
		const list = (office: boolean) => {
			const q = new Sequence(this.bound, this, office);
			fill(q, office);
			return q;
		};
		const { parts: office, calls } = list(true);
		if (office.length < 2) return [];
		const at = new Map(list(false).parts.map((e, i) => [e, i]));
		const parts = office.filter((e) => at.has(e));
		const inside = (a: Expression, b: Expression) => within(b, a);
		const first = new Set<Expression>();
		/** The parts in front of `parts[j]` whose order with it shows. */
		const before = (j: number) =>
			parts.slice(0, j).filter((a) => !inside(a, parts[j]!) && this.conflicts(a, parts[j]!));
		parts.forEach((b, j) => {
			for (const a of before(j)) if (at.get(a)! > at.get(b)!) first.add(a);
		});
		const { proc, ctx } = this.x;
		if (calls.length > 0 && checksOrder({ ctx, proc }))
			for (const c of calls)
				for (const e of calledBeforeConversions(this.bound, ctx.facts.effects, c))
					if (at.has(e)) first.add(e);
		for (let changed = first.size > 0; changed;) {
			changed = false;
			parts.forEach((b, j) => {
				if (!first.has(b)) return;
				for (const a of before(j)) {
					if (first.has(a)) continue;
					first.add(a);
					changed = true;
				}
			});
		}
		// A part of another that nothing comes between runs with it.
		return parts.filter((a, i) => {
			if (!first.has(a)) return false;
			const outer = parts.findIndex((b, j) => j > i && first.has(b) && inside(a, b));
			if (outer < 0) return true;
			return parts
				.slice(i + 1, outer)
				.some((b) => first.has(b) && !inside(b, parts[outer]!) && this.conflicts(a, b));
		});
	}

	/** Evaluates `calls` in order, and what `work` makes with their values. */
	private after(calls: readonly Expression[], work: () => Expr): Expr {
		const { proc, ctx } = this.x;
		if (!proc || calls.length === 0) return work();
		// A part of a later one is a name by then, which only a function inside can use.
		let count = calls.findIndex((e, i) => calls.slice(0, i).some((a) => within(e, a)));
		if (count < 0) count = calls.length;
		const now = calls.slice(0, count);
		const values = now.map((e) => this.x.expr(e));
		const names = now.map((e) => {
			const name = proc.fresh(withName(e), true);
			ctx.imports.reserveLocal(name);
			return name;
		});
		now.forEach((e, i) => this.done.set(e, names[i] as string));
		const body = this.after(calls.slice(count), work);
		for (const e of now) this.done.delete(e);
		return call(this.x.helper('vbFirst'), [
			...values,
			{ kind: 'arrow', params: names.map((name) => ({ name })), body },
		]);
	}

	/** Whether it can show which of two parts comes first. */
	private conflicts(a: Expression, b: Expression): boolean {
		const { effects } = this.x.ctx.facts;
		// What an error stops shows where one is handled.
		const { proc, ctx } = this.x;
		const traps = !!proc && checksOrder({ ctx, proc });
		const stops = (at: Expression, other: Expression) =>
			(this.makes(at) && (callsOut(this.bound, other) || divides(other))) ||
			(traps && this.mayFail(at) && (callsOut(this.bound, other) || this.makes(other)));
		if (stops(a, b) || stops(b, a)) return true;
		const [x, y] = [this.placeOf(a), this.placeOf(b)];
		if (x && y) return false;
		if (x) return this.mayChange(b, x);
		return y ? this.mayChange(a, y) : effects.conflict(a, b);
	}

	/** Whether reading `e` can make the object of a variable declared `As New`, and that shows. */
	private makes(e: Expression): boolean {
		if (e.kind === 'MemberAccess' && e.object) return this.makes(e.object);
		const b = e.kind === 'Name' ? this.bound.binding(e) : undefined;
		if (b?.kind !== 'variable' || !b.symbol.isNew || b.symbol.type.kind !== 'object') return false;
		const module = this.bound.module(b.symbol.type.classModule ?? '');
		return ['class_initialize', 'class_terminate'].some((n) => module?.groups.has(n));
	}

	/** Whether finding the place `e` names can fail: an index of a Variant, a field of a With block. */
	private mayFail(e: Expression): boolean {
		if (divides(e)) return true;
		if (e.kind === 'CallOrIndex') return this.bound.invocation(e)?.kind === 'dynamic';
		return e.kind === 'MemberAccess' && !e.object;
	}

	private mayChange(by: Expression, place: VariableSymbol | ParamSymbol): boolean {
		const { cells, effects } = this.x.ctx.facts;
		// Nothing but this procedure reaches a plain variable of it.
		const own = 'scope' in place ? place.scope === 'local' : place.passing === 'ByVal';
		const whole = place.type.kind !== 'array' && place.type.kind !== 'udt';
		return (!own || !whole || cells.has(place as never)) && effects.changes(by, place);
	}

	/** The variable `e` reads, when that is all it does. */
	private placeOf(e: Expression): VariableSymbol | ParamSymbol | undefined {
		if (isCall(this.bound, e) || (e.kind === 'CallOrIndex' && callsOut(this.bound, e)))
			return undefined;
		for (let at: Expression | null = e; at;) {
			const b = this.bound.binding(at);
			if (b?.kind === 'variable' || b?.kind === 'param' || b?.kind === 'implicit') return b.symbol;
			if (at.kind === 'CallOrIndex' && this.bound.invocation(at)?.kind === 'index') at = at.target;
			else if (at.kind === 'MemberAccess' && b?.kind === 'udtField') at = at.object;
			else return undefined;
		}
		return undefined;
	}

	isRead(e: Expression): boolean {
		if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return false;
		const { kind } = this.x.typeOf(e);
		return kind !== 'array' && kind !== 'udt' && this.placeOf(e) !== undefined;
	}

	isReference(): boolean {
		return false;
	}

	/** `e` is a variable, or an element or field of one. */
	isPlace(e: Expression): boolean {
		return this.placeOf(e) !== undefined;
	}
}

/** The parts of a place as JavaScript finds it, from the variable on. */
const inwards = (parts: readonly Expression[]): Expression[] => [...parts].reverse();

/** The indexes a place is reached through, and the object it belongs to. */
function subscriptsOf(target: Expression): Expression[] {
	const out: Expression[] = [];
	for (let at: Expression | null = target; at;) {
		if (at.kind === 'CallOrIndex') {
			for (const a of at.args) if (a.value) out.push(a.value);
			at = at.target;
		} else at = at.kind === 'MemberAccess' ? at.object : null;
	}
	return out;
}

/** Whether `part` is in `e`, or is it. */
function within(e: Expression, part: Expression): boolean {
	if (e === part) return true;
	let found = false;
	forEachChild(e, (child) => {
		found ||= within(child as Expression, part);
	});
	return found;
}
