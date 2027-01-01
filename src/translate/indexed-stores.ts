// Assignments with indices: `a(i) = v` to an array element, `Prop(i) = v` and `obj.Item(i) = v` to
// a Property Let or Set, `v(i) = x` on an object or an array known only at run time, `obj!key = v`.
import type { Argument, AssignmentStatement, Expression } from 'vba-interpreter/lang';
import {
	VARIANT,
	type BoundProcedure,
	type CallSite,
	type StaticType,
} from 'vba-interpreter/semantic';
import { LET_VARIANT } from '../bridge/names';
import { classVariable } from '../order/declared-variant';
import { assign, call, id, present, str, type Expr, type Stmt } from '../ts/ast';
import type { AssignTranslator } from './assign';
import type { BodyTranslator } from './body';
import { reachedMark } from './reached';
import { storeReference } from './coerce';
import { spanned as stmt } from './context';
import { callsOut } from './lifetime';
import { nullableStore } from './null-text';
import { variantExpr } from './numeric-variant';
import { checksOrder, orderShows, storeLater, valueFirst } from './value-first';

export class IndexedStores {
	constructor(
		private readonly body: BodyTranslator,
		private readonly assign: AssignTranslator,
	) {}

	private get x() {
		return this.body.x;
	}

	private get ctx() {
		return this.body.ctx;
	}

	/** The indices of a property store, with omitted ones filled in: the value comes after them. */
	indices(setter: BoundProcedure, args: readonly Argument[], site?: CallSite): Expr[] {
		const byRef = (value: Expression) =>
			site?.params.some((p) => p?.passing === 'ref' && p.expression === value) === true;
		const out = this.x.calls.args.forInterface(setter, args, byRef);
		const omitted = out.some((a) => a.kind === 'spread')
			? 0
			: setter.params.filter((p) => !p.paramArray).length - 1 - out.length;
		return [...out, ...Array.from({ length: Math.max(0, omitted) }, () => id('undefined'))];
	}

	/** What `Set` gives a property: one that takes a Variant is given any value, others an object (424). */
	reference(e: Expression, type: StaticType): Expr {
		if (type.kind === 'variant') return present(this.x.expr(e));
		return storeReference(this.x, e, type, this.x.expr(e));
	}

	/** `obj!key = v`: the default member with the key as a String. */
	dictionary(
		s: AssignmentStatement,
		target: Extract<Expression, { kind: 'DictionaryAccess' }>,
	): Stmt[] {
		const object = this.x.calls.objectOf(target);
		if (!object) return this.body.untranslated(s as never, 'A !key outside a With block');
		const set = s.assignment === 'Set';
		const value = set ? this.x.expr(s.value) : this.assign.given(s.value, VARIANT);
		const owner = target.object ?? this.ctx.bound.withBlock(target)?.statement.object;
		const type = owner && this.x.typeOf(owner);
		// `v!key = x` works where `v("key") = x` is refused, so the mark tells them apart.
		const mark =
			this.ctx.module.basic || !type
				? ''
				: type.kind === 'variant'
					? 'Key'
					: reachedMark(this.x, type);
		const store = call(this.x.helper('vbStoreIndex'), [
			object,
			str(''),
			str((set ? 'set' : 'let') + mark),
			str(target.key.name),
			value,
		]);
		return [stmt(store, s)];
	}

	/**
	 * `list(Next()) = item`, `list` an array of Variants: `item` is evaluated first, but the default
	 * member of the object it gives is read once the subscripts have run.
	 */
	private readLast(
		s: AssignmentStatement,
		element: StaticType,
		target: Extract<Expression, { kind: 'CallOrIndex' }>,
	): Expr | undefined {
		const { kind } = this.x.typeOf(s.value);
		if (element.kind !== 'variant' || this.ctx.module.basic) return undefined;
		if (kind !== 'object' && kind !== 'variant') return undefined;
		if (!target.args.some((a) => a.value && callsOut(this.ctx.bound, a.value))) return undefined;
		// (What arithmetic gives is never an object, and a Variant keeps the kind of its number.)
		const sum = s.value.kind === 'Binary' || s.value.kind === 'Unary';
		const item = sum ? variantExpr(this.x, s.value) : this.x.expr(s.value);
		const value = kind === 'object' ? item : call(this.x.helper('copyArray'), [item]);
		const place = this.x.calls.index(this.x.expr(target.target), target.args);
		return storeLater(this.body, value, (next) =>
			assign(place, call(this.x.helper(LET_VARIANT), [next])),
		);
	}

	/** The mark of what a store with indices is given to. */
	private reached(base: Expression, named: boolean): string {
		const owner =
			named && base.kind === 'MemberAccess'
				? (base.object ?? this.ctx.bound.withBlock(base)?.statement.object)
				: base;
		if (!owner) return '';
		const type =
			(named ? undefined : classVariable(this.ctx.bound, owner)?.type) ?? this.x.typeOf(owner);
		// A Variant finds a member called by name as an Object does.
		return type.kind === 'variant' && named ? '' : reachedMark(this.x, type);
	}

	/** `a(i) = v`, `obj.Item(i) = v`, `Prop(i) = v`. */
	store(s: AssignmentStatement, target: Extract<Expression, { kind: 'CallOrIndex' }>): Stmt[] {
		const inv = this.ctx.bound.invocation(target);
		if (inv?.kind === 'call') {
			const access = s.assignment === 'Set' ? 'set' : 'let';
			const callee = target.target;
			const cb = this.ctx.bound.binding(callee);
			const object = callee.kind === 'MemberAccess' ? this.x.calls.objectOf(callee) : null;
			const receiver = this.x.calls.receiver(
				inv.group,
				cb?.kind === 'procedure' ? cb.receiver : 'none',
				object,
			);
			const setter = inv.group.forAccess(access);
			const args = setter
				? this.indices(setter, target.args, inv.site)
				: target.args.map((a) => (a.value ? this.x.expr(a.value) : id('undefined')));
			const type = setter?.params.at(-1)?.type ?? VARIANT;
			const value =
				access === 'set'
					? this.reference(s.value, type)
					: (nullableStore(this.x, this.ctx.facts.nullText.stored(target), s.value) ??
						this.assign.given(s.value, type));
			if (setter && args.length && receiver) {
				// A late-bound store below instead evaluates its indices first.
				const name = this.body.proc.fresh('nextValue', true);
				this.ctx.imports.reserveLocal(name);
				const given = target.args.flatMap((a) => (a.value ? [a.value] : []));
				const late =
					checksOrder(this.body) && [s.value, ...given].some((e) => callsOut(this.ctx.bound, e));
				const on = late ? call(this.x.helper('vbReceiver'), [receiver]) : receiver;
				const body = this.x.calls.store(inv.group, access, on, args, id(name));
				return [
					stmt(
						call(this.x.helper('vbStoreProperty'), [
							value,
							{ kind: 'arrow', params: [{ name }], body },
						]),
						s,
					),
				];
			}
			const store = (v: Expr) => this.x.calls.store(inv.group, access, receiver, args, v);
			// `let_Total(i, v)`: the property of a standard module.
			const indices = target.args.flatMap((a) => (a.value ? [a.value] : []));
			const later = setter && !receiver && orderShows(this.body, s.value, indices);
			return [stmt(later ? storeLater(this.body, value, store) : store(value), s)];
		}
		const element = this.x.typeOf(target);
		const base = target.target;
		const type = this.x.typeOf(base);
		if (inv?.kind !== 'index' && (type.kind === 'object' || type.kind === 'variant')) {
			const binding = this.ctx.bound.binding(base);
			const hostGlobal =
				base.kind === 'Name' &&
				(binding?.kind === 'hostGlobal' || binding?.kind === 'documentObject')
					? base.name.name
					: null;
			const member = base.kind === 'MemberAccess' && binding?.kind === 'member' ? base : null;
			const receiver = hostGlobal
				? this.ctx.imports.hostObject()
				: member
					? this.x.calls.objectOf(member)
					: this.x.expr(base);
			if (receiver) {
				const access = s.assignment === 'Set' ? 'set' : 'let';
				const group = member && this.ctx.facts.interfaceGroup(member);
				const setter = group?.forAccess(access);
				if (group && setter) {
					const args = this.indices(setter, target.args);
					const type = setter.params.at(-1)?.type ?? VARIANT;
					const value =
						access === 'set' ? this.reference(s.value, type) : this.assign.given(s.value, type);
					const object = call(this.x.helper('vbRequireObject'), [receiver]);
					const store = this.x.calls.store(group, access, object, args, value);
					return [stmt(this.x.calls.args.withRefs(args, store), s)];
				}
				const basic =
					this.ctx.module.basic &&
					type.kind === 'variant' &&
					access === 'let' &&
					!s.explicitLet &&
					(inv?.kind === 'dynamic' ||
						(binding?.kind === 'dynamic' && this.ctx.facts.usesFallback(binding.fallback)));
				const value = basic
					? this.x.coerced(s.value, VARIANT)
					: access === 'set'
						? this.x.expr(s.value)
						: this.assign.given(s.value, VARIANT);
				// A variable of the class is read, and its copy takes the value, as in Office.
				const field = member && this.ctx.facts.isField(member) ? member : null;
				const memberName = field ? '' : (hostGlobal ?? member?.member.name ?? '');
				const args =
					hostGlobal || member
						? this.x.calls.args.late(target.args, undefined, memberName !== '')
						: this.x.calls.args.written(target.args);
				const store = call(this.x.helper('vbStoreIndex'), [
					field
						? call(this.x.helper('copyArray'), [this.x.expr(field)])
						: member
							? receiver
							: receiver,
					str(memberName),
					str(
						basic
							? 'basic'
							: access + this.reached(base, !!member && !field),
					),
					...args,
					value,
				]);
				return [stmt(this.x.calls.args.withRefs(args, store), s)];
			}
		}
		const subscripts = target.args.map((arg) => arg.value);
		if (
			inv?.kind === 'index' &&
			this.x.typeOf(target.target).kind === 'array' &&
			s.assignment === 'Let' &&
			(element.kind !== 'object' || (this.ctx.module.basic && !s.explicitLet)) &&
			subscripts.length > 0 &&
			subscripts.every((index) => index != null)
		) {
			const unread = this.readLast(s, element, target);
			if (unread) return [stmt(unread, s)];
			// An early-bound array Let evaluates and coerces its value before any subscript.
			const indices = subscripts.map((index) => this.x.long(index));
			const store = call(this.x.helper('vbStoreArray'), [
				this.assign.storedValue(s, element),
				this.x.expr(target.target),
				...indices,
			]);
			const list = this.ctx.bound.binding(target.target);
			if (list?.kind === 'param' && list.symbol.paramArray) this.ctx.waits?.putsInto(store);
			return [stmt(store, s)];
		}
		const place =
			inv?.kind === 'index' || this.x.typeOf(target.target).kind !== 'object'
				? this.x.calls.index(this.x.expr(target.target), target.args)
				: null;
		if (!place) {
			return this.body.untranslated(
				s as never,
				'An assignment through a default member with arguments is not supported',
			);
		}
		if (inv?.kind === 'index' && s.assignment === 'Let' && element.kind === 'object') {
			this.ctx.waits?.value(place, target, element);
			return this.assign.letDefault(s, place, element);
		}
		return [stmt(valueFirst(this.body, s, place, this.assign.storedValue(s, element)), s)];
	}
}
