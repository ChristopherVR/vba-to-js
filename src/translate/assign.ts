// Assignments (`x = v`, `Set x = v`, `obj.Prop = v`). The ones with indices are in
// `indexed-stores.ts`.
import { isDeclaredVariant } from '../order/declared-variant';
import type { AssignmentStatement, Expression } from 'vba-interpreter/lang';
import {
	basicAssignment,
	scalarType,
	VARIANT,
	type ObjectType,
	type StaticType,
} from 'vba-interpreter/semantic';
import { throughResult } from './through-result';
import { assign, call, present, str, type Expr, type Stmt } from '../ts/ast';
import type { BodyTranslator } from './body';
import { basicStore, coerceLet, storeReference } from './coerce';
import { spanned as stmt } from './context';
import { IndexedStores } from './indexed-stores';
import { accessorForm, isWatched } from './members';
import { autoInstance, hooked } from './locals';
import { isByteArray } from './types';
import { callsOut, holdsObject } from './lifetime';
import { nullableStore } from './null-text';
import { nativeNumber, variantExpr } from './numeric-variant';
import { checksOrder, valueFirst } from './value-first';
import { wideNumber } from './wide';
import { isHelper } from './held';
import { isInert } from '../order/runs-code';
import { isStorage, seenAfter, singleSource } from '../order/single-store';

const SETTERS: Readonly<Record<string, string>> = {
	setDate: 'SetDate',
	setTime: 'SetTime',
	setCalendar: 'SetCalendar',
};

/** A variable or a field of one, which can be read again without running anything. */
const named = (e: Expression): boolean =>
	e.kind === 'Name' || (e.kind === 'MemberAccess' && e.object !== null && named(e.object));

/** Whether what `e` gives may be held elsewhere, unlike what an operator makes. */
const isPlace = (e: Expression): boolean =>
	e.kind === 'Name' || e.kind === 'MemberAccess' || e.kind === 'CallOrIndex';

export class AssignTranslator {
	private readonly indexed: IndexedStores;

	constructor(private readonly body: BodyTranslator) {
		this.indexed = new IndexedStores(body, this);
	}

	private get x() {
		return this.body.x;
	}

	private get ctx() {
		return this.body.ctx;
	}

	/** The assignments whose value is `roundSingle(...)`, which `checkSingle()` follows. */
	private readonly rounded = new Set<AssignmentStatement>();

	/** The value stored into a place of type `t`: coerced for Let, copied for records and arrays. */
	storedValue(s: AssignmentStatement, t: StaticType): Expr {
		const value = this.converted(s, t);
		if (!isHelper(this.x, value, 'asSingle') && !isHelper(this.x, value, 'CSng')) return value;
		if (!this.overflowsLate(s, t) || value.args.length !== 1) return value;
		this.rounded.add(s);
		return call(this.x.helper('roundSingle'), value.args);
	}

	/** Whether Excel stores what overflows a Single before the error, and code here can see it. */
	private overflowsLate(s: AssignmentStatement, t: StaticType): boolean {
		const { target } = s;
		const { bound, module } = this.ctx;
		if (module.basic || s.assignment === 'Set' || t.kind !== 'scalar') return false;
		const element = target.kind === 'CallOrIndex';
		if (element && !target.args.every((a) => a.value && isInert(bound, a.value))) return false;
		const b = bound.binding(element ? target.target : target);
		return (
			isStorage(b) &&
			singleSource(bound, s.value) !== null &&
			seenAfter(bound, b, checksOrder(this.body))
		);
	}

	private converted(s: AssignmentStatement, t: StaticType): Expr {
		const basic = basicStore(this.x, s, t);
		if (s.assignment === 'Set' || basic) {
			const variant = !this.ctx.module.basic && isDeclaredVariant(this.ctx.bound, s.target);
			const ref = basic ?? storeReference(this.x, s.value, t, this.x.expr(s.value), variant);
			return this.escaped(s.target, ref);
		}
		const text = nullableStore(this.x, this.ctx.facts.nullText.stored(s.target), s.value);
		if (text) return text;
		// A native host property receives an ordinary JavaScript number. An untyped
		// late-bound property may also be implemented by the host.
		if (t.kind === 'variant' && s.target.kind === 'MemberAccess') {
			const source = this.x.typeOf(s.value);
			const object = s.target.object ?? this.ctx.bound.withBlock(s.target)?.statement.object;
			const receiver = object && this.x.typeOf(object);
			if (
				source.kind === 'scalar' &&
				receiver?.kind !== 'udt' &&
				!(receiver?.kind === 'object' && receiver.classModule && !this.x.calls.fromHost(s.target))
			)
				return !this.x.calls.fromHost(s.target) &&
					(this.ctx.options.exactNumbers || (wideNumber(source) && this.lateStore(s)))
					? variantExpr(this.x, s.value)
					: nativeNumber(this.x, this.x.expr(s.value), source);
			if (source.kind === 'variant' && this.x.calls.fromHost(s.target))
				return nativeNumber(this.x, coerceLet(this.x, s.value, t), source);
		}
		// Even a Variant-to-Variant Let reads a contained object's default member once.
		if (t.kind === 'variant' && this.x.typeOf(s.value).kind === 'variant') {
			return call(this.x.helper('copyArray'), [
				call(this.x.helper('asVariant'), [this.x.coerced(s.value, t)]),
			]);
		}
		const v = coerceLet(this.x, s.value, t, s.target);
		if (isByteArray(t)) return v; // asByteArray already made a typed copy.
		if (
			(t.kind === 'udt' || t.kind === 'array') &&
			isPlace(s.value) &&
			this.x.typeOf(s.value).kind === t.kind
		) {
			// What stands for a record that holds objects must see them go: it is assigned in place.
			const inPlace = this.ctx.facts.recordPlaces || (this.ctx.facts.terminators && holdsObject(t));
			if (t.kind === 'udt' && inPlace && named(s.target))
				return call(this.x.helper('copyRecord'), [v, this.x.expr(s.target)]);
			return call(this.x.helper('copy'), [v]);
		}
		return v;
	}

	/** A host object does not count the reference it is given. */
	private escaped(target: Expression, value: Expr): Expr {
		if (!this.ctx.facts.terminators) return value;
		const b = this.ctx.bound.binding(target);
		const kind = b?.kind;
		if (
			target.kind === 'Name' &&
			(kind === 'hostGlobal' || (b?.kind === 'dynamic' && !this.ctx.facts.usesFallback(b.fallback)))
		)
			return call(this.x.helper('escapeReference'), [value]);
		return target.kind === 'MemberAccess' && kind === 'member' && this.x.calls.fromHost(target)
			? call(this.x.helper('escapeReference'), [value])
			: value;
	}

	/**
	 * A store into a member of an object known only at run time, which `vbSetMember` makes: it
	 * tells a class of the project from a host object where that matters (what counts references,
	 * and the form of large numbers).
	 */
	private lateStore(s: AssignmentStatement): boolean {
		const { target } = s;
		if (target.kind !== 'MemberAccess' || this.x.calls.fromHost(target)) return false;
		const receiver = target.object ?? this.ctx.bound.withBlock(target)?.statement.object;
		const type = receiver && this.x.typeOf(receiver);
		if (!type || (type.kind === 'object' && type.classModule)) return false;
		if (this.converts(target)) return true;
		if (s.assignment === 'Set') return this.ctx.facts.terminators;
		// Late-bound scalar writes on a named object must preserve VBA property errors.
		return (
			this.ctx.options.exactNumbers !== undefined ||
			wideNumber(this.x.typeOf(s.value)) ||
			(this.x.typeOf(s.value).kind === 'scalar' && target.object?.kind === 'Name')
		);
	}

	/** Whether a class of the project has a member of the name, whose type says what it receives. */
	private converts(target: Extract<Expression, { kind: 'MemberAccess' }>): boolean {
		return this.ctx.facts.late.converts(target.member.name);
	}

	/** The value a late-bound store hands over: a Property Let may take an object as it is. */
	private lateValue(s: AssignmentStatement, t: StaticType): Expr {
		const { target } = s;
		if (s.assignment === 'Set' || target.kind !== 'MemberAccess') return this.storedValue(s, t);
		if (this.x.typeOf(s.value).kind === 'scalar' && !this.converts(target))
			return this.storedValue(s, t);
		return this.given(s.value, t);
	}

	/**
	 * The right side of a Let as its receiver gets it: a Property Let that takes a Variant is given
	 * an object itself, any other type its value.
	 */
	given(value: Expression, t: StaticType): Expr {
		// The property can change its value, which is not the caller's record or array.
		if (t.kind === 'udt' || t.kind === 'array') {
			const v = coerceLet(this.x, value, t);
			return isPlace(value) && !isByteArray(t) ? call(this.x.helper('copy'), [v]) : v;
		}
		return t.kind === 'variant' && this.x.typeOf(value).kind === 'object'
			? call(this.x.helper('copyArray'), [this.x.expr(value)])
			: coerceLet(this.x, value, t);
	}

	assignment(s: AssignmentStatement): Stmt[] {
		const out = this.store(s);
		if (!this.rounded.delete(s)) return out;
		return [...out, stmt(call(this.x.helper('checkSingle'), []), s)];
	}

	private store(s: AssignmentStatement): Stmt[] {
		const target = s.target;
		const through = throughResult(this.x, s);
		if (through) return [stmt(through, s)];
		const b =
			target.kind === 'Name' || target.kind === 'MemberAccess'
				? this.ctx.bound.binding(target)
				: undefined;
		if (b?.kind === 'libraryFunction' && b.entry.setter) {
			// `Date = d`: the session's clock and calendar.
			const setter = SETTERS[b.entry.setter];
			const value = this.x.coerced(s.value, VARIANT);
			if (setter) return [stmt(call(this.x.helper(setter), [value]), s)];
		}
		// A property of the project: `obj.Name = v` or `let_Name(v)`.
		const group =
			b?.kind === 'procedure'
				? b.group
				: b?.kind === 'member' && target.kind === 'MemberAccess'
					? this.ctx.facts.interfaceGroup(target)
					: undefined;
		if (group && target.kind !== 'CallOrIndex') {
			const object = target.kind === 'MemberAccess' ? this.x.calls.objectOf(target) : null;
			const receiver =
				b?.kind === 'procedure'
					? this.x.calls.receiver(group, b.receiver, object)
					: object && call(this.x.helper('vbRequireObject'), [object]);
			const proc = group.forAccess(s.assignment === 'Set' ? 'set' : 'let');
			const param = proc?.params.at(-1)?.type ?? VARIANT;
			const value =
				nullableStore(this.x, this.ctx.facts.nullText.stored(target), s.value) ??
				this.given(s.value, param);
			const access = s.assignment === 'Set' ? 'set' : 'let';
			// `obj.Total = Sum()`: an object that is Nothing fails once `Sum` has run.
			const checked =
				b?.kind === 'procedure' &&
				b.receiver === 'object' &&
				receiver !== null &&
				checksOrder(this.body) &&
				// A setter that is awaited is a call, which looks at the object before its arguments.
				(callsOut(this.ctx.bound, s.value) ||
					(access === 'let' && this.ctx.waits !== undefined && value.kind === 'call'));
			return [
				stmt(
					this.x.calls.store(
						group,
						access,
						checked ? call(this.x.helper('vbReceiver'), [receiver]) : receiver,
						proc ? this.indexed.indices(proc, []) : [],
						s.assignment === 'Set' ? this.indexed.reference(s.value, param) : value,
					),
					s,
				),
			];
		}
		if (
			b?.kind === 'variable' &&
			b.symbol.scope === 'module' &&
			!autoInstance(b.symbol) &&
			this.ctx.isOther(b.symbol.module)
		) {
			const setter = this.ctx.imports.fromModule(
				b.symbol.module,
				this.ctx.generated(b.symbol.module).setter(this.ctx.valueName(b.symbol.name)),
			);
			return [stmt(call(setter, [this.storedValue(s, b.symbol.type)]), s)];
		}
		if (
			b?.kind === 'variable' &&
			b.symbol.withEvents &&
			!(this.ctx.isClass && isWatched(b.symbol)) &&
			s.assignment === 'Set'
		) {
			const hook = hooked(this.x, b.symbol, this.x.expr(s.value));
			return [stmt(assign(this.x.variable(b.symbol), hook), s)];
		}
		if (this.isErr(target) && s.assignment === 'Let') {
			// `Err = 11` sets its default member.
			const value = this.storedValue(s, scalarType('Long'));
			return [stmt(call(this.x.helper('vbLetDefault'), [this.x.helper('Err'), value]), s)];
		}
		if (target.kind === 'CallOrIndex') return this.indexed.store(s, target);
		if (target.kind === 'DictionaryAccess') return this.indexed.dictionary(s, target);
		const t = this.x.typeOf(target);
		// A public field is bound as a member. Recover its declared storage from the
		// bound class, so Let writes the referenced object's default property.
		if (b?.kind === 'member' && target.kind === 'MemberAccess') {
			const receiver = target.object ?? this.ctx.bound.withBlock(target)?.statement.object;
			const type = receiver && this.x.typeOf(receiver);
			if (type?.kind === 'object' && type.classModule) {
				const field = this.ctx.bound.module(type.classModule)?.members.get(b.name.toLowerCase());
				if (field && 'kind' in field && field.kind === 'variable' && field.isPublic) {
					if (field.type.kind === 'object' && s.assignment === 'Let')
						return this.letDefault(s, this.x.expr(target), field.type, true);
					const value = this.storedValue(s, field.type);
					return [
						stmt(
							this.stored(s, store(this.x.place(target), value, this.x, s.assignment === 'Set')),
							s,
						),
					];
				}
			}
		}
		if (
			t.kind === 'variant' &&
			target.kind === 'MemberAccess' &&
			b?.kind === 'member' &&
			this.lateStore(s)
		) {
			const object = this.x.calls.objectOf(target);
			if (object) {
				const name = this.ctx.facts.names.declared(b.name);
				return [
					stmt(
						call(this.x.helper('vbSetMember'), [
							object,
							str(name),
							// The member is found before its value is seen to be no object.
							s.assignment === 'Set' ? present(this.x.expr(s.value)) : this.lateValue(s, t),
							...(s.assignment === 'Set' ? [str('set')] : []),
						]),
						s,
					),
				];
			}
		}
		// `obj = v` (Let) on an object: stores through the default member.
		if (s.assignment === 'Let' && t.kind === 'object' && !basicAssignment(this.ctx.module, s, b)) {
			return this.letDefault(s, this.x.expr(target), t);
		}
		const isSet = s.assignment === 'Set';
		const place = this.x.place(target);
		const value = this.storedValue(s, t);
		const plain = store(place, value, this.x, isSet);
		if (b?.kind === 'param' && b.symbol.passing === 'ByRef' && t.kind === 'variant')
			this.ctx.waits?.putsInto(plain);
		const field = b?.kind === 'udtField' && plain.kind === 'assign';
		const out = field ? valueFirst(this.body, s, place, value) : plain;
		return [stmt(this.stored(s, out), s)];
	}

	private stored(s: AssignmentStatement, out: Expr): Expr {
		if (s.assignment === 'Set') this.ctx.waits?.sets.add(out);
		return out;
	}

	/** `Err`, or `Err()`. */
	private isErr(e: Expression): boolean {
		if (e.kind === 'CallOrIndex') return e.args.length === 0 && this.isErr(e.target);
		const b = this.ctx.bound.binding(e);
		return b?.kind === 'libraryObject' && b.entry.name === 'Err';
	}

	letDefault(s: AssignmentStatement, target: Expr, type: ObjectType, publicField = false): Stmt[] {
		const module = type.classModule ? this.ctx.bound.module(type.classModule) : undefined;
		const group = module?.defaultMember;
		const setter = group?.forAccess('let');
		// A default Property Let accepting a Variant receives the actual argument.
		// A public field store goes through the field's Let conversion first.
		const passObject =
			setter?.params.at(-1)?.type.kind === 'variant' &&
			this.x.typeOf(s.value).kind === 'object' &&
			!publicField;
		const args = [target, passObject ? this.x.expr(s.value) : coerceLet(this.x, s.value, VARIANT)];
		if (module && group && setter) {
			const form = accessorForm(
				group,
				setter,
				(n) => this.ctx.valueName(n),
				this.ctx.generated(module.name),
			);
			if (form.style === 'accessor') args.push(str(form.name));
		}
		return [stmt(call(this.x.helper('vbLetDefault'), args), s)];
	}
}

/**
 * `target = value`, or `vbSetMember(obj, 'name', value)` when the target is a member read through
 * `vbMember` (a name of JavaScript's own machinery), which cannot be assigned to. A target already
 * reported as untranslatable stays the `notTranslated(...)` call it became.
 */
function store(target: Expr, value: Expr, x: { helper(name: string): Expr }, set = false): Expr {
	if (target.kind !== 'call' || target.callee.kind !== 'id') return assign(target, value);
	const helper = /^(?:vba\d*_)?(vbMember|notTranslated)$/.exec(target.callee.name)?.[1];
	if (helper === 'vbMember' && target.args.length === 2) {
		return call(x.helper('vbSetMember'), [...target.args, value, ...(set ? [str('set')] : [])]);
	}
	// A target that has no value (`Debug.Foo = 1`), already reported: raises error 445 when run.
	if (helper === 'notTranslated') return target;
	return assign(target, value);
}
