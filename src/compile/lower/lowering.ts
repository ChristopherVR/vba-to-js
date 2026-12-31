// The services one procedure's lowering shares: its context, the place resolver, the coercer and
// the expression and call lowerers. Statement lowerers receive this object instead of reaching
// for each other, so each lowerer stays a small class with one job.
import type { Expression } from 'vba-interpreter/lang';
import { isVariant, VARIANT, type StaticType } from 'vba-interpreter/semantic';
import { awaitExpr, lit, rt, rtCall } from '../ir/build';
import type { JsExpr } from '../ir/nodes';
import { interfaceMember as qualified } from '../abi/interface-member';
import { checkedClass } from './checked-class';
import { Coercer } from './coerce';
import type { ProcContext } from './context';
import { CallLowerer } from './expr/calls';
import { ExpressionLowerer } from './expr/expressions';
import { HeldLowerer } from './held';
import { OrderLowerer } from './order';
import { PlaceResolver } from './places';
import { settle } from './settle';
import { givesValue } from '../../order/paren';
import { typingOf } from '../../order/comparison-typing';
import { lengthArithmetic } from '../../order/declared-length';
import { reprOf, type Lowered, type Repr } from './repr';

export class Lowering {
	readonly places: PlaceResolver;
	readonly coerce = new Coercer();
	readonly exprs: ExpressionLowerer;
	readonly calls: CallLowerer;
	readonly held: HeldLowerer;
	readonly order: OrderLowerer;

	constructor(readonly ctx: ProcContext) {
		this.places = new PlaceResolver(ctx);
		this.exprs = new ExpressionLowerer(this);
		this.calls = new CallLowerer(this);
		this.held = new HeldLowerer(this);
		this.order = new OrderLowerer(this);
	}

	/** Lowers an expression read for its value. */
	expr(e: Expression): Lowered {
		const l = this.exprs.lower(e);
		// Read for its value here, it cannot reach a default member (the binder's fact).
		return l.simple || this.ctx.bound.mayCallDefault(e) ? l : { ...l, simple: true };
	}

	/** An expression as a runtime Value. */
	/**
	 * The name a late member access uses: qualified with the interface (`IShape.Area`) when the
	 * object is declared as a class that other classes implement, so the call reaches the
	 * object's implementation of that interface rather than its own public members.
	 */
	memberName(target: Expression, name: string): string {
		if (target.kind !== 'MemberAccess') return name;
		const receiver = target.object ?? this.ctx.bound.withBlock(target)?.statement.object;
		if (!receiver) return name;
		const t = this.typeOf(receiver);
		if (t.kind !== 'object' || t.classModule === null) return name;
		const module = this.ctx.bound.module(t.classModule);
		if (!module || !this.ctx.program.analysis.interfaces.has(module)) return name;
		return qualified(module.name, name);
	}

	/**
	 * An operand read for its simple value: an object, or a Variant that may hold one, gives its
	 * default member, which a host may answer asynchronously (settled here). Operators,
	 * conditions, Print and stores use it; `Is`, `Set`, TypeName and arguments do not. Operands the
	 * binder knows cannot call a default member (`mayCallDefault`) are marked `simple` by `expr`.
	 */
	scalar(l: Lowered, number = false): Lowered {
		if (l.repr.kind !== 'value' || l.simple) return l;
		if (l.repr.vt !== 9 && l.repr.vt !== 12) return l;
		if (!isVariant(l.type) && l.type.kind !== 'object') return l;
		// A Variant that holds Nothing is no number (13); an object variable raises 91.
		const read = number && isVariant(l.type) && !this.ctx.module.basic ? 'dvn' : 'dv';
		return { ...l, expr: this.settle(rtCall(read, l.expr)) };
	}

	/**
	 * What a Let stores in a Variant place: an object's default member read once, which may be an
	 * object itself (`scalar` reads on to a simple value, which a typed place gets anyway).
	 */
	letOnce(l: Lowered): Lowered {
		if (l.repr.kind !== 'value' || l.simple) return l;
		if (l.repr.vt !== 9 && l.repr.vt !== 12) return l;
		if (!isVariant(l.type) && l.type.kind !== 'object') return l;
		return {
			expr: this.settle(rtCall('lv', l.expr)),
			repr: { kind: 'value', vt: 12 },
			type: VARIANT,
		};
	}

	/** `scalar` of an expression, as a Value. */
	simpleValue(e: Expression): JsExpr {
		return this.coerce.toValue(this.scalar(this.expr(e)));
	}

	/** An expression Let-coerced to a String, as a Value (a String keeps its identity). */
	stringValue(e: Expression): JsExpr {
		return this.coerce.toStoredValue(this.scalar(this.expr(e)), 8);
	}

	/** The truth of an If/While/Until condition. */
	condition(e: Expression): JsExpr {
		return this.order.alone(e, () => this.truth(e));
	}

	/** The same where nothing runs ahead: the condition of `Loop Until`. */
	truth(e: Expression): JsExpr {
		return this.coerce.toCondition(this.scalar(this.expr(e)));
	}

	/** A ParamArray argument: an omitted slot (`F(1, , 3)`) passes Missing. */
	restValue(e: Expression | null): JsExpr {
		return e ? this.value(e) : rt('MISSING');
	}

	value(e: Expression): JsExpr {
		return this.coerce.toValue(this.expr(e));
	}

	/** An expression converted to the raw form of `vt` (2, 3, 5, 8 or 11). */
	raw(e: Expression, vt: number): JsExpr {
		return this.coerce.toRaw(this.scalar(this.expr(e)), vt);
	}

	/** An expression Let-coerced into storage of representation `to`. */
	stored(e: Expression, to: Repr): JsExpr {
		if (to.kind === 'value' && to.vt === 6) {
			const cur = this.exprs.operators.currency(e);
			if (cur) return cur.expr;
		}
		const l = this.expr(e);
		const typed = to.kind === 'raw' || (to.kind === 'value' && to.vt !== 9 && to.vt !== 12);
		return this.coerce.toRepr(typed ? this.scalar(l) : l, to);
	}

	/** The checked object Value of `e` for a place of type `to` (`Set`): error 13 for another class. */
	objectFor(to: StaticType, e: Expression, value: JsExpr, variant = false): JsExpr {
		if (variant) return rtCall('setv', value, lit(undefined), lit(true));
		const name = this.checkedClass(to, this.typeOf(e));
		return name === null ? rtCall('setv', value) : rtCall('setv', value, lit(name));
	}

	/** The class a place of type `to` must check an object from a place of type `from` against. */
	checkedClass(to: StaticType, from: StaticType | null): string | null {
		const name = checkedClass(to);
		const same =
			to.kind === 'object' &&
			from?.kind === 'object' &&
			from.classModule === to.classModule &&
			from.className?.toLowerCase() === to.className?.toLowerCase();
		return same ? null : name;
	}

	typeOf(e: Expression): StaticType {
		const { bound } = this.ctx;
		if (givesValue(bound, e)) return VARIANT;
		return (this.ctx.module.basic ? undefined : lengthArithmetic(bound, e)) ?? bound.typeOf(e);
	}

	/** What a comparison of the two knows before it runs. */
	typing(left: Expression, right: Expression): ReturnType<typeof typingOf> {
		const { bound, module } = this.ctx;
		return module.basic ? bound.comparisonTyping(left, right) : typingOf(bound, left, right);
	}

	reprOfType(t: StaticType): Repr {
		return reprOf(t);
	}

	/**
	 * A runtime result that may be a Promise (a host call, an async procedure): awaited in an
	 * async procedure (only when it is one), refused with error 51 in a synchronous one.
	 */
	settle(e: JsExpr): JsExpr {
		return settle(this.ctx, e);
	}

	/** The result of calling a compiled procedure: awaited only when the callee is async. */
	settleProc(e: JsExpr, calleeAsync: boolean): JsExpr {
		if (!calleeAsync) return e;
		// The callee parks its own waits, so the run is not waiting on its host here.
		return this.ctx.isAsync ? awaitExpr(e) : this.settle(e);
	}
}
