// Calls, indexes and member access: what the binder's invocation and binding of each node say it
// is (a procedure of the project, a library function, an array element, a run-time member).
import type {
	Argument,
	CallOrIndex,
	DictionaryAccess,
	Expression,
	MemberAccess,
	NewExpression,
} from 'vba-interpreter/lang';
import type { Binding, BoundProcedure, PropertyGroup } from 'vba-interpreter/semantic';
import { isJsMachinery, isUnsafeMember } from '../bridge/names';
import { assign, call, id, member, str, type Expr } from '../ts/ast';
import { ArgumentTranslator } from './arguments';
import type { ExpressionTranslator } from './expressions';
import { LibraryCalls } from './library-calls';
import { accessorForm, canonicalErr, isHostType } from './members';

/** Why a member of a qualifier that is not an object (`Debug.Foo(1)`) is reported. */
const NO_OBJECT = 'has no object to look the member up on';

export class CallTranslator {
	readonly args: ArgumentTranslator;
	readonly libraries: LibraryCalls;

	constructor(private readonly x: ExpressionTranslator) {
		this.args = new ArgumentTranslator(x);
		this.libraries = new LibraryCalls(x, this.args);
	}

	private get ctx() {
		return this.x.ctx;
	}

	/** Where a procedure of the project is reached from: `this`, an object, or a module. */
	receiver(
		group: PropertyGroup,
		kind: 'none' | 'self' | 'object',
		object: Expr | null,
	): Expr | null {
		if (kind === 'object' && object) return object;
		if (kind === 'self' && group.module.perInstance) return id('this');
		return null;
	}

	/** Reads (`get`) or calls (`call`) a procedure group with arguments. */
	invoke(group: PropertyGroup, access: 'get' | 'call', target: Expr | null, args: Expr[]): Expr {
		const proc = group.forAccess(access);
		if (!proc) return call(this.x.helper('notTranslated'), [str(group.name)]);
		const form = accessorForm(
			group,
			proc,
			(n) => this.ctx.valueName(n),
			this.ctx.generated(proc.module.name),
		);
		if (target === null) {
			const name = this.standardName(proc, form.name);
			return call(name, args);
		}
		if (form.style === 'accessor') return this.objectMember(target, form.name, true);
		return this.objectCall(target, form.name, args, true);
	}

	/** A standard module's procedure, imported when it is another module's. */
	private standardName(proc: BoundProcedure, name: string): Expr {
		if (this.ctx.isOther(proc.module.name))
			return this.ctx.imports.fromModule(proc.module.name, name);
		return id(name);
	}

	/** A Let or Set through a procedure group: `obj.Name = v`, `obj.let_Name(i, v)`, `let_X(v)`. */
	store(
		group: PropertyGroup,
		access: 'let' | 'set',
		target: Expr | null,
		args: Expr[],
		value: Expr,
	): Expr {
		const proc = group.forAccess(access) ?? group.forAccess(access === 'let' ? 'set' : 'let');
		if (!proc) return call(this.x.helper('notTranslated'), [str(`${group.name} =`)]);
		const form = accessorForm(
			group,
			proc,
			(n) => this.ctx.valueName(n),
			this.ctx.generated(proc.module.name),
		);
		if (target === null) return call(this.standardName(proc, form.name), [...args, value]);
		if (form.style === 'accessor') return this.objectStore(target, form.name, value, true);
		return this.objectCall(target, form.name, [...args, value], true);
	}

	/** A name used as a value that calls something: a Function, Property Get or library function. */
	callName(e: Expression, b: Binding): Expr {
		switch (b.kind) {
			case 'procedure':
				return this.invoke(b.group, 'get', this.receiver(b.group, b.receiver, null), []);
			case 'libraryFunction':
				return this.libraries.value(b.entry.name, e);
			case 'declare':
				return call(id(this.ctx.valueName(b.symbol.name)), []);
			default:
				return this.x.bound(b, e);
		}
	}

	/**
	 * Whether `obj.name` must go through the guarded helpers: a name of JavaScript's own machinery
	 * (see `UNSAFE_MEMBERS`), in any case for an object known only at run time (a host object may
	 * look names up without case), spelled exactly for a member the project declares (`known`).
	 */
	private guarded(name: string, known: boolean): boolean {
		return known ? isJsMachinery(name) : isUnsafeMember(name);
	}

	/**
	 * `obj.name` read, or `vbMember(obj, 'constructor')` for a name of JavaScript's own machinery,
	 * which the helper answers only for a member the object or its class defines (else error 438).
	 * Every member read whose name comes from VBA goes through here.
	 */
	objectMember(object: Expr, name: string, known = false): Expr {
		return this.guarded(name, known)
			? call(this.x.helper('vbMember'), [object, str(name)])
			: member(object, name);
	}

	/** `obj.name(args)`, or `vbCall(obj, 'name', args)` for a guarded name. */
	objectCall(object: Expr, name: string, args: readonly Expr[], known = false): Expr {
		return this.guarded(name, known)
			? call(this.x.helper('vbCall'), [object, str(name), ...args])
			: call(member(object, name), [...args]);
	}

	/** `obj.name = value`, or `vbSetMember(obj, 'name', value)` for a guarded name. */
	objectStore(object: Expr, name: string, value: Expr, known = false): Expr {
		return this.guarded(name, known)
			? call(this.x.helper('vbSetMember'), [object, str(name), value])
			: assign(member(object, name), value);
	}

	/** `obj.member`, `Module.member`, `.member` in a With block, `obj!key`. */
	member(e: MemberAccess | DictionaryAccess): Expr {
		const object = this.objectOf(e);
		const b = this.ctx.bound.binding(e);
		if (e.kind === 'DictionaryAccess') {
			if (!object) return this.x.notValue(e, NO_OBJECT);
			return call(this.x.helper('vbIndex'), [object, str(e.key.name)]);
		}
		if (!b)
			return object ? this.objectMember(object, e.member.name) : this.x.notValue(e, NO_OBJECT);
		switch (b.kind) {
			case 'procedure':
				return this.invoke(b.group, 'get', this.receiver(b.group, b.receiver, object), []);
			case 'udtField':
				return this.objectMember(object as Expr, b.field.name, true);
			case 'errMember':
				return this.objectMember(this.x.helper('Err'), canonicalErr(b.name));
			case 'libraryFunction':
				return this.libraries.value(b.entry.name, e);
			case 'member':
				if (!object) return this.x.notValue(e, NO_OBJECT);
				return this.objectMember(object, this.ctx.facts.memberName(b.name));
			case 'variable':
				if (b.symbol.scope === 'instance' && object) {
					return this.objectMember(object, this.ctx.valueName(b.symbol.name), true);
				}
				return this.x.bound(b, e);
			default:
				return this.x.bound(b, e);
		}
	}

	/** The object of a member access: the expression, or the With block's subject. */
	objectOf(e: MemberAccess | DictionaryAccess): Expr | null {
		if (e.object) {
			const b = this.ctx.bound.binding(e.object);
			// `Module1.Foo` and `VBA.Left`: the qualifier is not an object.
			if (b?.kind === 'module' || b?.kind === 'libraryObject') return null;
			return this.x.expr(e.object);
		}
		const block = this.ctx.bound.withBlock(e);
		const name = block ? this.x.proc?.withs.get(block.statement) : undefined;
		return name ? id(name) : null;
	}

	/** `target(args)`: a call, an array element or a default member. */
	callOrIndex(e: CallOrIndex): Expr {
		const inv = this.ctx.bound.invocation(e);
		switch (inv?.kind) {
			case 'call': {
				const callee = e.target;
				const b = this.ctx.bound.binding(callee);
				const object =
					callee.kind === 'MemberAccess' && b?.kind === 'procedure' ? this.objectOf(callee) : null;
				const receiverKind = b?.kind === 'procedure' ? b.receiver : 'none';
				const target = this.receiver(inv.group, receiverKind, object);
				const proc = inv.group.forAccess('get') as BoundProcedure;
				if (inv.indexResult) {
					const result = this.invoke(inv.group, 'get', target, []);
					return this.index(result, e.args);
				}
				return this.invoke(inv.group, 'get', target, this.args.forSite(inv.site, proc, e.args));
			}
			case 'library':
				return this.libraries.call(inv.entry.name, inv.site, e.args, e);
			case 'index':
				return this.index(this.x.expr(e.target), e.args);
			case 'declare':
				return call(id(this.ctx.valueName(inv.symbol.name)), this.args.written(e.args));
			case 'member': {
				const target = e.target;
				const object = target.kind === 'MemberAccess' ? this.objectOf(target) : null;
				return object ? this.lateCall(object, inv.name, e) : this.x.notValue(e, NO_OBJECT);
			}
			default:
				return this.dynamicIndex(e);
		}
	}

	/** `a(i, j)` on an array the binder knows: `a[i][j]`. */
	index(target: Expr, args: readonly Argument[]): Expr {
		let out = target;
		for (const a of args)
			out = { kind: 'index', object: out, index: a.value ? this.x.long(a.value) : id('undefined') };
		return out;
	}

	/** `v(i)` decided at run time (a Variant array, or an object's default member). */
	private dynamicIndex(e: CallOrIndex): Expr {
		const t = this.ctx.bound.typeOf(e.target);
		const target = this.x.expr(e.target);
		if (t.kind === 'array') return this.index(target, e.args);
		if (t.kind === 'object' && t.className?.toLowerCase() === 'collection') {
			return call(member(target, 'Item'), this.args.written(e.args));
		}
		// A member of a host object called with arguments: `host.Range('A1')`.
		const b = this.ctx.bound.binding(e.target);
		if (b?.kind === 'member' && e.target.kind === 'MemberAccess') {
			const object = this.objectOf(e.target);
			return object ? this.lateCall(object, b.name, e) : this.x.notValue(e, NO_OBJECT);
		}
		if (b && ['hostGlobal', 'dynamic', 'documentObject'].includes(b.kind)) {
			if (b.kind !== 'dynamic' || !b.fallback?.usage.written)
				return call(target, this.args.written(e.args));
		}
		return call(this.x.helper('vbIndex'), [target, ...this.args.written(e.args)]);
	}

	/**
	 * `obj.Name(args)` on an object known only at run time: a direct call on a host object (whose
	 * interface the user supplies), else `vbCall`, which calls a method or indexes a property.
	 */
	private lateCall(object: Expr, name: string, e: CallOrIndex): Expr {
		const canonical = this.ctx.facts.memberName(name);
		if (this.fromHost(e.target))
			return this.objectCall(object, canonical, this.args.written(e.args));
		return call(this.x.helper('vbCall'), [object, str(canonical), ...this.args.written(e.args)]);
	}

	/** Whether an expression is reached from a host object (`Range("A1").Font`, `.Cells` in a With). */
	fromHost(e: Expression): boolean {
		for (let n: Expression | null = e; n;) {
			if (n.kind === 'CallOrIndex') n = n.target;
			else if (n.kind === 'MemberAccess') {
				if (n.object) n = n.object;
				else n = this.ctx.bound.withBlock(n)?.statement.object ?? null;
			} else if (n.kind === 'Name') {
				const b = this.ctx.bound.binding(n);
				if (b?.kind === 'variable' || b?.kind === 'param') return isHostType(b.symbol.type);
				return (
					b?.kind === 'hostGlobal' ||
					b?.kind === 'documentObject' ||
					(b?.kind === 'dynamic' && !b.fallback?.usage.written)
				);
			} else return false;
		}
		return false;
	}

	/** `New Class`. */
	newObject(e: NewExpression): Expr {
		const module = this.ctx.bound.module(e.type.name);
		if (module && module.perInstance) {
			const cls = this.ctx.isOther(module.name)
				? this.ctx.imports.fromModule(module.name, module.name)
				: id(module.name);
			return { kind: 'new', callee: cls, args: [] };
		}
		if (
			e.type.name.toLowerCase() === 'collection' ||
			e.type.name.toLowerCase() === 'vba.collection'
		) {
			return { kind: 'new', callee: this.x.helper('Collection'), args: [] };
		}
		this.ctx.bag.warning(
			'unsupported',
			`New ${e.type.name}: the class is not in the project; it is created with CreateObject`,
			e.span,
		);
		return call(this.x.helper('CreateObject'), [str(e.type.name)]);
	}
}
