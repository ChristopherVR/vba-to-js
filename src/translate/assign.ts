// Assignments (`x = v`, `Set x = v`, `obj.Prop = v`, `a(i) = v`), ReDim and Erase, and the
// statements that rewrite a string in place (`Mid(s, i) = x`, `LSet`, `RSet`).
import type {
	Argument,
	AssignmentStatement,
	EraseStatement,
	Expression,
	LSetStatement,
	MidAssignmentStatement,
	ReDimStatement,
} from 'vba-interpreter/lang';
import {
	basicAssignment,
	VARIANT,
	type BoundProcedure,
	type CallSite,
	type ObjectType,
	type StaticType,
} from 'vba-interpreter/semantic';
import { throughResult } from './through-result';
import { assign, call, id, str, type Expr, type Stmt } from '../ts/ast';
import type { BodyTranslator } from './body';
import { basicStore, coerceLet, storeReference } from './coerce';
import { at } from './context';
import { recordArguments } from './records';
import { accessorForm } from './members';
import { autoInstance } from './locals';
import { isByteArray } from './types';
import { nullableStore } from './null-text';
import { nativeNumber, variantExpr } from './numeric-variant';

const SETTERS: Readonly<Record<string, string>> = {
	setDate: 'SetDate',
	setTime: 'SetTime',
	setCalendar: 'SetCalendar',
};

const stmt = (expr: Expr, s: { span: Expression['span'] }): Stmt => ({
	kind: 'expr',
	expr,
	at: at(s.span),
});

/** A variable or a field of one, which can be read again without running anything. */
const named = (e: Expression): boolean =>
	e.kind === 'Name' || (e.kind === 'MemberAccess' && e.object !== null && named(e.object));

export class AssignTranslator {
	constructor(private readonly body: BodyTranslator) {}

	private get x() {
		return this.body.x;
	}

	private get ctx() {
		return this.body.ctx;
	}

	/** The value stored into a place of type `t`: coerced for Let, copied for records and arrays. */
	private storedValue(s: AssignmentStatement, t: StaticType): Expr {
		const basic = basicStore(this.x, s, t);
		if (s.assignment === 'Set' || basic) {
			const ref = basic ?? storeReference(this.x, s.value, t, this.x.expr(s.value));
			return this.escaped(s.target, ref);
		}
		const text = nullableStore(this.x, this.ctx.facts.nullText.stored(s.target), s.value);
		if (text) return text;
		// A native host property receives an ordinary JavaScript number. An untyped
		// late-bound property may also be implemented by the host.
		if (t.kind === 'variant' && s.target.kind === 'MemberAccess') {
			const source = this.x.typeOf(s.value);
			const receiver = s.target.object && this.x.typeOf(s.target.object);
			if (
				source.kind === 'scalar' &&
				receiver?.kind !== 'udt' &&
				!(receiver?.kind === 'object' && receiver.classModule && !this.x.calls.fromHost(s.target))
			)
				return this.ctx.options.exactNumbers && !this.x.calls.fromHost(s.target)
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
		const isPlace = ['Name', 'MemberAccess', 'CallOrIndex'].includes(s.value.kind);
		if (
			(t.kind === 'udt' || t.kind === 'array') &&
			isPlace &&
			this.x.typeOf(s.value).kind === t.kind
		) {
			if (t.kind === 'udt' && this.ctx.facts.addresses.uses && named(s.target))
				return call(this.x.helper('copyRecord'), [v, this.x.expr(s.target)]);
			return call(this.x.helper('copy'), [v]);
		}
		return v;
	}

	/** A record's field does not count its reference, and neither does a host object's. */
	private escaped(target: Expression, value: Expr): Expr {
		if (!this.ctx.facts.terminators) return value;
		const { kind } = this.ctx.bound.binding(target) ?? {};
		if (target.kind === 'Name' && (kind === 'dynamic' || kind === 'hostGlobal'))
			return call(this.x.helper('escapeReference'), [value]);
		return kind === 'udtField' ||
			(target.kind === 'MemberAccess' && kind === 'member' && this.x.calls.fromHost(target))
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
		return s.assignment === 'Set'
			? this.ctx.facts.terminators
			: this.ctx.options.exactNumbers !== undefined;
	}

	assignment(s: AssignmentStatement): Stmt[] {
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
			// A Property Let taking a Variant receives the right side itself.
			const value =
				param.kind === 'variant' && this.x.typeOf(s.value).kind === 'object'
					? call(this.x.helper('copyArray'), [this.x.expr(s.value)])
					: (nullableStore(this.x, this.ctx.facts.nullText.stored(target), s.value) ??
						coerceLet(this.x, s.value, param));
			const access = s.assignment === 'Set' ? 'set' : 'let';
			return [
				stmt(
					this.x.calls.store(
						group,
						access,
						receiver,
						[],
						s.assignment === 'Set' ? this.x.expr(s.value) : value,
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
		if (b?.kind === 'variable' && b.symbol.withEvents && s.assignment === 'Set') {
			const hook = call(this.x.helper('hookEvents'), [
				id('this'),
				str(this.ctx.valueName(b.symbol.name)),
				this.x.expr(s.value),
			]);
			return [stmt(assign(this.x.variable(b.symbol), hook), s)];
		}
		if (target.kind === 'CallOrIndex') return this.indexed(s, target);
		if (target.kind === 'DictionaryAccess') return this.dictionary(s, target);
		const t = this.x.typeOf(target);
		// A public field is bound as a member. Recover its declared storage from the
		// bound class, so Let writes the referenced object's default property.
		if (s.assignment === 'Let' && b?.kind === 'member' && target.kind === 'MemberAccess') {
			const receiver = target.object ?? this.ctx.bound.withBlock(target)?.statement.object;
			const type = receiver && this.x.typeOf(receiver);
			if (type?.kind === 'object' && type.classModule) {
				const field = this.ctx.bound.module(type.classModule)?.members.get(b.name.toLowerCase());
				if (field && 'kind' in field && field.kind === 'variable' && field.isPublic) {
					if (field.type.kind === 'object')
						return this.letDefault(s, this.x.expr(target), field.type, true);
					return [stmt(store(this.x.expr(target), this.storedValue(s, field.type), this.x), s)];
				}
			}
		}
		// Late-bound scalar writes on a named object must preserve VBA property errors.
		if (
			t.kind === 'variant' &&
			target.kind === 'MemberAccess' &&
			b?.kind === 'member' &&
			(this.lateStore(s) ||
				(s.assignment === 'Let' &&
					this.x.typeOf(s.value).kind === 'scalar' &&
					target.object?.kind === 'Name' &&
					!this.x.calls.fromHost(target)))
		) {
			const object = this.x.calls.objectOf(target);
			if (object) {
				const name = this.ctx.facts.memberName(b.name);
				return [
					stmt(
						call(this.x.helper('vbSetMember'), [
							object,
							str(name),
							this.storedValue(s, t),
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
		return [
			stmt(this.stored(s, store(this.x.place(target), this.storedValue(s, t), this.x, isSet)), s),
		];
	}

	private stored(s: AssignmentStatement, out: Expr): Expr {
		if (s.assignment === 'Set') this.ctx.waits?.sets.add(out);
		return out;
	}

	/** The indices of a property store, with omitted ones filled in: the value comes after them. */
	private indices(setter: BoundProcedure, args: readonly Argument[], site?: CallSite): Expr[] {
		const byRef = (value: Expression) =>
			site?.params.some((p) => p?.passing === 'ref' && p.expression === value) === true;
		const out = this.x.calls.args.forInterface(setter, args, byRef);
		const omitted = out.some((a) => a.kind === 'spread')
			? 0
			: setter.params.filter((p) => !p.paramArray).length - 1 - out.length;
		return [...out, ...Array.from({ length: Math.max(0, omitted) }, () => id('undefined'))];
	}

	/** `obj!key = v`: the default member with the key as a String. */
	private dictionary(
		s: AssignmentStatement,
		target: Extract<Expression, { kind: 'DictionaryAccess' }>,
	): Stmt[] {
		const object = this.x.calls.objectOf(target);
		if (!object) return this.body.untranslated(s as never, 'A !key outside a With block');
		const set = s.assignment === 'Set';
		const value = set ? this.x.expr(s.value) : coerceLet(this.x, s.value, VARIANT);
		const store = call(this.x.helper('vbStoreIndex'), [
			object,
			str(''),
			str(set ? 'set' : 'let'),
			str(target.key.name),
			value,
		]);
		return [stmt(store, s)];
	}

	/** `a(i) = v`, `obj.Item(i) = v`, `Prop(i) = v`. */
	private indexed(
		s: AssignmentStatement,
		target: Extract<Expression, { kind: 'CallOrIndex' }>,
	): Stmt[] {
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
			// Synchronous code hands the indices over as they are written.
			const args =
				setter && this.ctx.waits
					? this.indices(setter, target.args, inv.site)
					: target.args.map((a) => (a.value ? this.x.expr(a.value) : id('undefined')));
			const type = setter?.params.at(-1)?.type ?? VARIANT;
			const value =
				access === 'set'
					? this.x.expr(s.value)
					: (nullableStore(this.x, this.ctx.facts.nullText.stored(target), s.value) ??
						coerceLet(this.x, s.value, type));
			if (setter && args.length && receiver) {
				// A late-bound store below instead evaluates its indices first.
				const name = this.body.proc.fresh('nextValue', true);
				this.ctx.imports.reserveLocal(name);
				const body = this.x.calls.store(inv.group, access, receiver, args, id(name));
				return [
					stmt(
						call(this.x.helper('vbStoreProperty'), [
							value,
							{
								kind: 'arrow',
								params: [{ name }],
								body,
							},
						]),
						s,
					),
				];
			}
			return [stmt(this.x.calls.store(inv.group, access, receiver, args, value), s)];
		}
		const element = this.x.typeOf(target);
		const base = target.target;
		const type = this.x.typeOf(base);
		if (
			inv?.kind !== 'index' &&
			(type.kind === 'object' || type.kind === 'variant') &&
			!this.x.calls.fromHost(base)
		) {
			const member =
				base.kind === 'MemberAccess' && this.ctx.bound.binding(base)?.kind === 'member'
					? base
					: null;
			const receiver = member ? this.x.calls.objectOf(member) : this.x.expr(base);
			if (receiver) {
				const access = s.assignment === 'Set' ? 'set' : 'let';
				const group = member && this.ctx.facts.interfaceGroup(member);
				const setter = group?.forAccess(access);
				if (group && setter) {
					const args = this.ctx.waits
						? this.indices(setter, target.args)
						: this.x.calls.args.forInterface(setter, target.args);
					const type = setter.params.at(-1)?.type ?? VARIANT;
					const value = access === 'set' ? this.x.expr(s.value) : coerceLet(this.x, s.value, type);
					const object = call(this.x.helper('vbRequireObject'), [receiver]);
					const store = this.x.calls.store(group, access, object, args, value);
					return [stmt(this.x.calls.args.withRefs(args, store), s)];
				}
				const binding = this.ctx.bound.binding(base);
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
						: coerceLet(this.x, s.value, VARIANT);
				const args = member
					? this.x.calls.args.late(target.args)
					: this.x.calls.args.written(target.args);
				const store = call(this.x.helper('vbStoreIndex'), [
					receiver,
					str(member?.member.name ?? ''),
					str(basic ? 'basic' : access),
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
			// An early-bound array Let evaluates and coerces its value before any subscript.
			const indices = subscripts.map((index) => this.x.long(index));
			return [
				stmt(
					call(this.x.helper('vbStoreArray'), [
						this.storedValue(s, element),
						this.x.expr(target.target),
						...indices,
					]),
					s,
				),
			];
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
			return this.letDefault(s, place, element);
		}
		return [stmt(assign(place, this.storedValue(s, element)), s)];
	}

	private letDefault(
		s: AssignmentStatement,
		target: Expr,
		type: ObjectType,
		publicField = false,
	): Stmt[] {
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

	redim(s: ReDimStatement): Stmt[] {
		return s.clauses.map((c) => {
			const t = this.x.typeOf(c.target);
			const target = this.x.expr(c.target);
			const dims = this.x.bounds(c.bounds);
			if (s.preserve) {
				const helper = t.kind === 'variant' ? 'ReDimPreserveVariant' : 'ReDimPreserve';
				return stmt(call(this.x.helper(helper), [target, ...dims]), c);
			}
			if (t.kind === 'array') return stmt(call(this.x.helper('ReDim'), [target, ...dims]), c);
			if (!c.asClause && this.ctx.facts.usesTypedVariantArrays)
				return stmt(assign(target, call(this.x.helper('redimmedLike'), [target, ...dims])), c);
			const element = c.asClause
				? str(c.asClause.type.builtin ?? this.projectType(c.asClause.type.name))
				: str('Variant');
			return stmt(assign(target, call(this.x.helper('redimmed'), [element, ...dims])), c);
		});
	}

	/** A class of the project is held as any object. */
	private projectType(name: string): string {
		const isClass = this.ctx.bound.modules.some(
			(m) => m.kind !== 'standard' && m.name.toLowerCase() === name.toLowerCase(),
		);
		return isClass ? 'Object' : name;
	}

	erase(s: EraseStatement): Stmt[] {
		return s.targets.map((t) => stmt(call(this.x.helper('Erase'), [this.x.expr(t)]), t));
	}

	/** `Mid(s, i, n) = x`, `LSet s = x`, `RSet s = x`: `s = MidSet(s, i, n, x)`. */
	stringStatement(s: MidAssignmentStatement | LSetStatement): Stmt[] {
		if (s.kind === 'MidAssignment') {
			const args = [
				this.x.expr(s.start),
				s.length ? this.x.expr(s.length) : id('undefined'),
				this.x.expr(s.value),
			];
			const place = s.target;
			const name = s.function === 'MidB' ? 'MidBSet' : 'MidSet';
			if (
				place.kind === 'CallOrIndex' &&
				this.ctx.bound.invocation(place)?.kind === 'index' &&
				this.x.typeOf(place.target).kind === 'array'
			) {
				const indices = place.args.map((a) => (a.value ? this.x.long(a.value) : id('undefined')));
				const target = call(this.x.helper('refMidItem'), [this.x.expr(place.target), ...indices]);
				return [stmt(call(this.x.helper(`${name}Ref`), [target, ...args]), s)];
			}
			const target = this.x.expr(place);
			return [stmt(assign(this.x.place(place), call(this.x.helper(name), [target, ...args])), s)];
		}
		const target = this.x.expr(s.target);
		const type = this.x.typeOf(s.target);
		if (type.kind === 'udt') {
			// Between records of one type it is an assignment.
			const source = this.x.typeOf(s.value);
			if (s.kind === 'LSet' && source.kind === 'udt' && source.udt === type.udt)
				return [stmt(assign(target, call(this.x.helper('copy'), [this.x.expr(s.value)])), s)];
			const args = s.kind === 'LSet' && recordArguments(this.x, s.target, s.value);
			if (args) return [stmt(call(this.x.helper('LSetRecord'), args), s)];
			return this.body.untranslated(
				s,
				s.kind === 'LSet'
					? 'LSet between records that hold references (a String, a Variant, an object or a dynamic array) is not supported'
					: 'RSet between user-defined types is not supported',
			);
		}
		const text = call(this.x.helper(s.kind), [target, this.x.expr(s.value)]);
		return [stmt(assign(this.x.place(s.target), text), s)];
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
