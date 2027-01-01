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
import { isHelper } from './held';
import { isScriptingClass } from '../bridge/library-classes';
import { call, castTo, id, member, present, str, type Expr } from '../ts/ast';
import { ArgumentTranslator } from './arguments';
import type { ExpressionTranslator } from './expressions';
import { LibraryCalls } from './library-calls';
import { accessorForm, canonicalErr, isHostType } from './members';
import { exportedVariant } from './numeric-variant';
import { ObjectMembers } from './object-members';

/** Why a member of a qualifier that is not an object (`Debug.Foo(1)`) is reported. */
const NO_OBJECT = 'has no object to look the member up on';

/** Whether evaluating an argument can call something. */
function runsCode(e: Expr): boolean {
	switch (e.kind) {
		case 'id':
		case 'lit':
		case 'str':
		case 'member':
			return e.kind === 'member' && runsCode(e.object);
		default:
			return true;
	}
}

export class CallTranslator {
	readonly args: ArgumentTranslator;
	readonly libraries: LibraryCalls;
	/** Every member read, call and store whose name comes from VBA goes through here. */
	readonly objects: ObjectMembers;

	constructor(private readonly x: ExpressionTranslator) {
		this.args = new ArgumentTranslator(x);
		this.libraries = new LibraryCalls(x, this.args);
		this.objects = new ObjectMembers((name) => x.helper(name), x.ctx.waits);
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
	invoke(
		group: PropertyGroup,
		access: 'get' | 'call',
		target: Expr | null,
		args: Expr[],
		qualified = false,
	): Expr {
		const proc = group.forAccess(access);
		if (!proc) return call(this.x.helper('notTranslated'), [str(group.name)]);
		const form = accessorForm(
			group,
			proc,
			(n) => this.ctx.valueName(n),
			this.ctx.generated(proc.module.name),
		);
		if (target === null) {
			const name = this.standardName(proc, form.name, qualified);
			const invoke = this.noted(call(name, args), proc);
			return this.args.withRefs(
				args,
				exportedVariant(proc)
					? call(this.x.helper('variantCall'), [{ kind: 'arrow', params: [], body: invoke }])
					: invoke,
			);
		}
		if (form.style === 'accessor')
			return this.noted(this.objects.get(target, form.name, true), proc);
		const own = target.kind === 'id' && target.name === 'this';
		const receiver = own
			? target
			: !isHelper(this.x, target, 'vbReceiver') &&
				  args.some(runsCode) &&
				  (access === 'call' || this.checksOrder())
				? call(this.x.helper('vbReceiver'), [target])
				: access === 'call'
					? this.required(target)
					: target;
		return this.args.withRefs(
			args,
			this.noted(this.objects.call(receiver, form.name, args, true), proc),
		);
	}

	/** Whether an error may be handled here, so that what ran before it counts. */
	private checksOrder(): boolean {
		return this.ctx.options.overflowChecks ?? this.x.proc?.jumps?.trapsErrors ?? false;
	}

	/** The object of a call, error 91 for Nothing; a form's default instance always exists. */
	private required(object: Expr): Expr {
		const callee = object.kind === 'call' && object.callee.kind === 'id' ? object.callee.name : '';
		if (/^(?:vba\d*_)?defaultForm$/.test(callee)) return object;
		return call(this.x.helper('vbRequireObject'), [object]);
	}

	/** A standard module's procedure, imported when it is another module's. */
	private standardName(proc: BoundProcedure, name: string, qualified = false): Expr {
		if (this.ctx.isOther(proc.module.name))
			return this.ctx.imports.fromModule(proc.module.name, name, qualified);
		if (qualified && (proc.kind === 'Function' || proc.kind === 'Sub'))
			return this.ctx.qualified(name, 'procedure');
		return id(name);
	}

	/** The procedure `AddressOf` names, as a function. */
	procedure(e: Expression): Expr | null {
		const b = this.ctx.bound.binding(e);
		const proc = b?.kind === 'procedure' ? b.group.forAccess('call') : undefined;
		if (!proc || proc.module.perInstance) return null;
		return this.standardName(proc, this.ctx.valueName(proc.name), e.kind === 'MemberAccess');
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
		if (target === null)
			return this.noted(call(this.standardName(proc, form.name), [...args, value]), proc);
		if (form.style === 'accessor')
			return this.noted(this.objects.set(target, form.name, value, true), proc);
		return this.noted(this.objects.call(target, form.name, [...args, value], true), proc);
	}

	private noted(out: Expr, proc: BoundProcedure): Expr {
		this.ctx.waits?.calls.set(out, proc);
		return out;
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

	/** `obj.member`, `Module.member`, `.member` in a With block, `obj!key`. */
	member(e: MemberAccess | DictionaryAccess): Expr {
		const object = this.objectOf(e);
		const b = this.ctx.bound.binding(e);
		if (e.kind === 'DictionaryAccess') {
			if (!object) return this.x.notValue(e, NO_OBJECT);
			return call(this.x.helper('vbIndex'), [object, str(e.key.name)]);
		}
		if (!b)
			return object
				? this.objects.get(object, e.member.name, false, e.member.bracketed)
				: this.x.notValue(e, NO_OBJECT);
		switch (b.kind) {
			case 'procedure':
				return this.invoke(b.group, 'get', this.receiver(b.group, b.receiver, object), [], true);
			case 'udtField':
				return this.objects.get(object as Expr, b.field.name, true);
			case 'errMember':
				return this.objects.get(this.x.helper('Err'), canonicalErr(b.name));
			case 'libraryFunction':
				return this.libraries.value(b.entry.name, e);
			case 'member': {
				if (!object) return this.x.notValue(e, NO_OBJECT);
				const group = this.ctx.facts.interfaceGroup(e);
				if (group?.forAccess('get')) return this.invoke(group, 'get', this.required(object), []);
				const name = this.ctx.facts.names.declared(b.name);
				const receiver = e.object ?? this.ctx.bound.withBlock(e)?.statement.object;
				const type = receiver && this.x.typeOf(receiver);
				// A late-bound Object can hold Nothing or lack the requested member (91/438).
				const late =
					type?.kind === 'object'
						? type.className === null
						: type?.kind === 'variant' &&
							// Only an object of the project is known to lack a member no class declares.
							(this.ctx.facts.late.declares(b.name) ||
								this.ctx.bound.modules.some((m) => m.kind === 'class'));
				return late && !this.fromHost(e)
					? call(this.x.helper('vbMember'), [object, str(name)])
					: this.objects.get(object, name, false, e.member.bracketed);
			}
			case 'variable':
				if (b.symbol.scope === 'instance' && object) {
					const read = this.objects.get(object, this.ctx.valueName(b.symbol.name), true);
					this.ctx.waits?.variable(read, b.symbol);
					return read;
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
			// `Module1.Foo`, `VBAProject.Foo` and `VBA.Left`: the qualifier is not an object.
			if (b && ['module', 'project', 'libraryObject'].includes(b.kind)) return null;
			return this.x.expr(e.object);
		}
		const block = this.ctx.bound.withBlock(e);
		return block ? (this.x.proc?.withs.get(block.statement) ?? null) : null;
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
					const result = this.invoke(inv.group, 'get', target, [], callee.kind === 'MemberAccess');
					if (proc.returnType?.kind === 'object' || proc.returnType?.kind === 'variant')
						return call(this.x.helper('vbIndex'), [result, ...this.args.late(e.args)]);
					return this.index(result, e.args);
				}
				return this.invoke(
					inv.group,
					'get',
					target,
					this.args.forSite(inv.site, proc, e.args),
					callee.kind === 'MemberAccess',
				);
			}
			case 'library':
				return this.libraries.call(inv, e.args, e);
			case 'index':
				return this.index(
					this.ctx.facts.ranks.exceeds(e.target, e.args.length)
						? castTo(this.x.expr(e.target), 'any')
						: this.x.expr(e.target),
					e.args,
				);
			case 'declare':
				return call(id(this.ctx.valueName(inv.symbol.name)), this.args.written(e.args));
			case 'member': {
				const target = e.target;
				const binding = this.ctx.bound.binding(target);
				// `obj!key(args)` indexes what the default member returned for the key.
				if (binding?.kind === 'dynamic' || target.kind === 'DictionaryAccess')
					return this.dynamicIndex(e);
				const object = target.kind === 'MemberAccess' ? this.objectOf(target) : null;
				return object
					? this.lateCall(object, inv.name, target, e.args)
					: this.x.notValue(e, NO_OBJECT);
			}
			default:
				return this.dynamicIndex(e);
		}
	}

	/** `a(i, j)` on an array the binder knows: `a[i][j]`. */
	index(target: Expr, args: readonly Argument[]): Expr {
		let out = target;
		for (const a of args) {
			// A partial subscript yields the next dimension of the checked array.
			out = {
				kind: 'index',
				object: present(out),
				index: a.value ? this.x.long(a.value) : id('undefined'),
			};
		}
		return out;
	}

	/** `v(i)` decided at run time (a Variant array, or an object's default member). */
	private dynamicIndex(e: CallOrIndex): Expr {
		const t = this.ctx.bound.typeOf(e.target);
		const target = this.x.expr(e.target);
		if (t.kind === 'array') return this.index(target, e.args);
		if (
			t.kind === 'object' &&
			t.className?.toLowerCase() === 'collection' &&
			e.args.length === 1 &&
			!e.args[0]?.name
		) {
			return call(member(target, 'Item'), this.args.written(e.args));
		}
		// A member of a host object called with arguments: `host.Range('A1')`.
		const b = this.ctx.bound.binding(e.target);
		if (b?.kind === 'member' && e.target.kind === 'MemberAccess') {
			const object = this.objectOf(e.target);
			return object
				? this.lateCall(object, b.name, e.target, e.args)
				: this.x.notValue(e, NO_OBJECT);
		}
		if (b && ['hostGlobal', 'dynamic', 'documentObject'].includes(b.kind)) {
			if (this.ctx.facts.isUserForms(b))
				return call(member(target, 'Item'), this.args.written(e.args));
			if (b.kind !== 'dynamic' || !this.ctx.facts.usesFallback(b.fallback)) {
				if (e.target.kind === 'Name' && e.args.some((a) => a.name !== null)) {
					const actual = this.args.late(e.args, e.target.name.name);
					return this.args.withRefs(
						actual,
						call(this.x.helper('vbCall'), [
							this.ctx.imports.hostObject(),
							str(e.target.name.name),
							...actual,
						]),
					);
				}
				return call(target, this.args.host(e.args));
			}
		}
		return call(this.x.helper('vbIndex'), [target, ...this.args.late(e.args)]);
	}

	/**
	 * `obj.Name(args)` on an object known only at run time: a direct call on a host object (whose
	 * interface the user supplies), else `vbCall`, which calls a method or indexes a property.
	 */
	lateCall(
		object: Expr,
		name: string,
		callee: Expression,
		args: readonly Argument[],
		statement = false,
	): Expr {
		const canonical = this.ctx.facts.names.declared(name);
		if (this.fromHost(callee) && !args.some((a) => a.name !== null))
			return this.objects.call(object, canonical, this.args.host(args));
		const group = callee.kind === 'MemberAccess' && this.ctx.facts.interfaceGroup(callee);
		const access = statement ? 'call' : 'get';
		// `shelf.Kids("k")`, with Kids of an interface: the item of the Collection that it gives.
		const reader = group && !statement && args.length ? group.forAccess('get') : null;
		if (group && reader && !reader.params.length) {
			const result = this.invoke(group, 'get', this.required(object), []);
			return reader.returnType?.kind === 'array'
				? this.index(result, args)
				: call(this.x.helper('vbIndex'), [result, ...this.args.late(args)]);
		}
		if (group && group.reader) {
			return this.invoke(group, access, object, this.args.forInterface(group.reader, args));
		}
		// `score.Items(1)`, a variable of the class: its value is read first, then indexed.
		if (args.length && !statement && this.ctx.facts.isField(callee))
			return call(this.x.helper('vbIndex'), [this.x.expr(callee), ...this.args.late(args)]);
		const actual = this.args.late(args, name);
		return this.args.withRefs(
			actual,
			call(this.x.helper(statement ? 'vbInvoke' : 'vbCall'), [object, str(canonical), ...actual]),
		);
	}

	/** Whether an expression is reached from a host object (`Range("A1").Font`, `.Cells` in a With). */
	fromHost(e: Expression): boolean {
		for (let n: Expression | null = e; n;) {
			if (n.kind === 'CallOrIndex') n = n.target;
			else if (n.kind === 'MemberAccess') {
				if (this.formMember(n)) return true;
				if (n.object) n = n.object;
				else n = this.ctx.bound.withBlock(n)?.statement.object ?? null;
			} else if (n.kind === 'Name') {
				const b = this.ctx.bound.binding(n);
				if (b?.kind === 'variable' || b?.kind === 'param') return isHostType(b.symbol.type);
				return (
					b?.kind === 'hostGlobal' ||
					b?.kind === 'documentObject' ||
					(b?.kind === 'dynamic' && !this.ctx.facts.usesFallback(b.fallback))
				);
			} else return false;
		}
		return false;
	}

	/** Whether a member of a form is one its module does not declare: the host object's. */
	private formMember(e: MemberAccess): boolean {
		if (this.ctx.bound.binding(e)?.kind !== 'member') return false;
		const receiver = e.object ?? this.ctx.bound.withBlock(e)?.statement.object;
		const type = receiver && this.x.typeOf(receiver);
		const module =
			type?.kind === 'object' && type.classModule ? this.ctx.bound.module(type.classModule) : null;
		return module?.kind === 'form' && !module.members.has(e.member.name.toLowerCase());
	}

	/** `New Class`. */
	newObject(e: NewExpression): Expr {
		// `VBAProject.Score`: the binder resolved the project's name.
		const type = this.x.typeOf(e);
		const name = type.kind === 'object' && type.classModule ? type.classModule : e.type.name;
		const module = this.ctx.bound.module(name);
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
		if (!isScriptingClass(e.type.name))
			this.ctx.bag.warning(
				'unsupported',
				`New ${e.type.name}: the class is not in the project; the host makes the object, as for CreateObject`,
				e.span,
			);
		return call(this.x.helper('newObject'), [str(e.type.name)]);
	}
}
