// Assignments (`x = v`, `Set x = v`, `obj.Prop = v`, `a(i) = v`), ReDim and Erase, and the
// statements that rewrite a string in place (`Mid(s, i) = x`, `LSet`, `RSet`).
import type {
	AssignmentStatement,
	EraseStatement,
	Expression,
	LSetStatement,
	MidAssignmentStatement,
	ReDimStatement,
} from 'vba-interpreter/lang';
import { VARIANT, type ObjectType, type StaticType } from 'vba-interpreter/semantic';
import { assign, call, id, str, type Expr, type Stmt } from '../ts/ast';
import type { BodyTranslator } from './body';
import { coerceLet, storeReference } from './coerce';
import { at } from './context';
import { accessorForm } from './members';

const stmt = (expr: Expr, s: { span: Expression['span'] }): Stmt => ({
	kind: 'expr',
	expr,
	at: at(s.span),
});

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
		if (s.assignment === 'Set') return storeReference(this.x, s.value, t, this.x.expr(s.value));
		const v = coerceLet(this.x, s.value, t);
		const isPlace = ['Name', 'MemberAccess', 'CallOrIndex'].includes(s.value.kind);
		if (
			(t.kind === 'udt' || t.kind === 'array') &&
			isPlace &&
			this.x.typeOf(s.value).kind === t.kind
		) {
			return call(this.x.helper('copy'), [v]);
		}
		return v;
	}

	assignment(s: AssignmentStatement): Stmt[] {
		const target = s.target;
		const b =
			target.kind === 'Name' || target.kind === 'MemberAccess'
				? this.ctx.bound.binding(target)
				: undefined;
		// A property of the project: `obj.Name = v` or `let_Name(v)`.
		if (b?.kind === 'procedure' && target.kind !== 'CallOrIndex') {
			const object = target.kind === 'MemberAccess' ? this.x.calls.objectOf(target) : null;
			const receiver = this.x.calls.receiver(b.group, b.receiver, object);
			const proc = b.group.forAccess(s.assignment === 'Set' ? 'set' : 'let');
			const value = coerceLet(this.x, s.value, proc?.params.at(-1)?.type ?? VARIANT);
			const access = s.assignment === 'Set' ? 'set' : 'let';
			return [
				stmt(
					this.x.calls.store(
						b.group,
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
		const t = this.x.typeOf(target);
		// Late-bound scalar writes on a named object must preserve VBA property errors.
		if (
			s.assignment === 'Let' &&
			t.kind === 'variant' &&
			this.x.typeOf(s.value).kind === 'scalar' &&
			target.kind === 'MemberAccess' &&
			target.object?.kind === 'Name' &&
			b?.kind === 'member' &&
			!this.x.calls.fromHost(target)
		) {
			const object = this.x.calls.objectOf(target);
			if (object) {
				const name = this.ctx.facts.memberName(b.name);
				return [
					stmt(call(this.x.helper('vbSetMember'), [object, str(name), this.storedValue(s, t)]), s),
				];
			}
		}
		// `obj = v` (Let) on an object: stores through the default member.
		if (s.assignment === 'Let' && t.kind === 'object') {
			return this.letDefault(s, this.x.expr(target), t);
		}
		return [stmt(store(this.x.expr(target), this.storedValue(s, t), this.x), s)];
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
			const args = target.args.map((a) => (a.value ? this.x.expr(a.value) : id('undefined')));
			const value = access === 'set' ? this.x.expr(s.value) : coerceLet(this.x, s.value, VARIANT);
			return [stmt(this.x.calls.store(inv.group, access, receiver, args, value), s)];
		}
		const element = this.x.typeOf(target);
		const subscripts = target.args.map((arg) => arg.value);
		if (
			inv?.kind === 'index' &&
			this.x.typeOf(target.target).kind === 'array' &&
			s.assignment === 'Let' &&
			element.kind !== 'object' &&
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
			return this.letDefault(s, place, element);
		}
		return [stmt(assign(place, this.storedValue(s, element)), s)];
	}

	private letDefault(s: AssignmentStatement, target: Expr, type: ObjectType): Stmt[] {
		const module = type.classModule ? this.ctx.bound.module(type.classModule) : undefined;
		const group = module?.defaultMember;
		const setter = group?.forAccess('let');
		const args = [target, coerceLet(this.x, s.value, VARIANT)];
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
			const element = c.asClause ? str(c.asClause.type.name) : str('Variant');
			return stmt(assign(target, call(this.x.helper('redimmed'), [element, ...dims])), c);
		});
	}

	erase(s: EraseStatement): Stmt[] {
		return s.targets.map((t) => stmt(call(this.x.helper('Erase'), [this.x.expr(t)]), t));
	}

	/** `Mid(s, i, n) = x`, `LSet s = x`, `RSet s = x`: `s = MidSet(s, i, n, x)`. */
	stringStatement(s: MidAssignmentStatement | LSetStatement): Stmt[] {
		const target = this.x.expr(s.target);
		if (s.kind === 'MidAssignment') {
			const args = [
				target,
				this.x.expr(s.start),
				s.length ? this.x.expr(s.length) : id('undefined'),
				this.x.expr(s.value),
			];
			return [
				stmt(
					assign(target, call(this.x.helper(s.function === 'MidB' ? 'MidBSet' : 'MidSet'), args)),
					s,
				),
			];
		}
		if (this.x.typeOf(s.target).kind === 'udt') {
			return this.body.untranslated(s, `${s.kind} between user-defined types is not supported`);
		}
		return [stmt(assign(target, call(this.x.helper(s.kind), [target, this.x.expr(s.value)])), s)];
	}
}

/**
 * `target = value`, or `vbSetMember(obj, 'name', value)` when the target is a member read through
 * `vbMember` (a name of JavaScript's own machinery), which cannot be assigned to. A target already
 * reported as untranslatable stays the `notTranslated(...)` call it became.
 */
function store(target: Expr, value: Expr, x: { helper(name: string): Expr }): Expr {
	if (target.kind !== 'call' || target.callee.kind !== 'id') return assign(target, value);
	const helper = /^(?:vba\d*_)?(vbMember|notTranslated)$/.exec(target.callee.name)?.[1];
	if (helper === 'vbMember' && target.args.length === 2) {
		return call(x.helper('vbSetMember'), [...target.args, value]);
	}
	// A target that has no value (`Debug.Foo = 1`), already reported: raises error 445 when run.
	if (helper === 'notTranslated') return target;
	return assign(target, value);
}
