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
import {
	LIBRARY_FUNCTIONS,
	type Binding,
	type BoundProcedure,
	type CallSite,
	type PropertyGroup,
	type StaticType,
} from 'vba-interpreter/semantic';
import { libraryTsName } from '../bridge/names';
import { call, id, member, str, type Expr } from '../ts/ast';
import { ArgumentTranslator } from './arguments';
import type { ExpressionTranslator } from './expressions';
import { accessorForm } from './members';

export class CallTranslator {
	readonly args: ArgumentTranslator;

	constructor(private readonly x: ExpressionTranslator) {
		this.args = new ArgumentTranslator(x);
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
		const form = accessorForm(group, proc, (n) => this.ctx.valueName(n));
		if (target === null) {
			const name = this.standardName(proc, form.name);
			return call(name, args);
		}
		if (form.style === 'accessor') return member(target, form.name);
		return call(member(target, form.name), args);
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
		const form = accessorForm(group, proc, (n) => this.ctx.valueName(n));
		if (target === null) return call(this.standardName(proc, form.name), [...args, value]);
		if (form.style === 'accessor')
			return { kind: 'assign', op: '=', target: member(target, form.name), value };
		return call(member(target, form.name), [...args, value]);
	}

	/** A name used as a value that calls something: a Function, Property Get or library function. */
	callName(e: Expression, b: Binding): Expr {
		switch (b.kind) {
			case 'procedure':
				return this.invoke(b.group, 'get', this.receiver(b.group, b.receiver, null), []);
			case 'libraryFunction':
				return this.library(b.entry.name, []);
			case 'declare':
				return call(id(this.ctx.valueName(b.symbol.name)), []);
			default:
				return this.x.bound(b, e);
		}
	}

	/** A library function call with translated arguments. */
	library(name: string, args: Expr[]): Expr {
		return call(this.x.helper(libraryTsName(name)), args);
	}

	/** `obj.member`, `Module.member`, `.member` in a With block, `obj!key`. */
	member(e: MemberAccess | DictionaryAccess): Expr {
		const object = this.objectOf(e);
		const b = this.ctx.bound.binding(e);
		if (e.kind === 'DictionaryAccess') {
			return call(this.x.helper('vbIndex'), [object ?? id('undefined'), str(e.key.name)]);
		}
		if (!b) return member(object ?? id('undefined'), e.member.name);
		switch (b.kind) {
			case 'procedure':
				return this.invoke(b.group, 'get', this.receiver(b.group, b.receiver, object), []);
			case 'udtField':
				return member(object as Expr, b.field.name);
			case 'errMember':
				return member(this.x.helper('Err'), canonicalErr(b.name));
			case 'libraryFunction':
				return this.library(b.entry.name, []);
			case 'member':
				return member(object ?? id('undefined'), this.ctx.facts.memberName(b.name));
			case 'variable':
				if (b.symbol.scope === 'instance' && object) {
					return member(object, this.ctx.valueName(b.symbol.name));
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
				return this.libraryCall(inv.entry.name, inv.site, e.args);
			case 'index':
				return this.index(this.x.expr(e.target), e.args);
			case 'declare':
				return call(id(this.ctx.valueName(inv.symbol.name)), this.args.written(e.args));
			case 'member': {
				const target = e.target;
				const object = target.kind === 'MemberAccess' ? this.objectOf(target) : null;
				return this.lateCall(object ?? id('undefined'), inv.name, e);
			}
			default:
				return this.dynamicIndex(e);
		}
	}

	/** A library call: the written arguments, or the matched ones when some are named. */
	libraryCall(name: string, site: CallSite, written: readonly Argument[]): Expr {
		if (name === 'Array') return call(this.x.helper('ArrayOf'), this.args.written(written));
		const args = written.some((a) => a.name !== null)
			? this.args.libraryPositional(site)
			: this.args.written(written);
		const entry = LIBRARY_FUNCTIONS.find((f) => f.name === name);
		if (this.ctx.compareText && entry?.convention === 'compare') {
			return call(member(this.x.helper('Text'), libraryTsName(name)), args);
		}
		return call(this.x.helper(libraryTsName(name)), args);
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
			return this.lateCall(this.objectOf(e.target) ?? id('undefined'), b.name, e);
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
		if (this.fromHost(e.target)) return call(member(object, canonical), this.args.written(e.args));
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

/** The canonical spelling of an Err member. */
function canonicalErr(name: string): string {
	const known = [
		'Number',
		'Description',
		'Source',
		'HelpFile',
		'HelpContext',
		'LastDllError',
		'Raise',
		'Clear',
	];
	return known.find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
}

/** A type naming a host class (`Dim r As Range`): its members are the host's. */
const isHostType = (t: StaticType): boolean =>
	t.kind === 'object' &&
	t.classModule === null &&
	t.className !== null &&
	t.className.toLowerCase() !== 'collection';
