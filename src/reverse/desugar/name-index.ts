// The functions, fields and calls of some hand-written files by name, for the passes that follow a
// value from where it is made to where it is used.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { ImportHomes } from './import-homes';
import { CHANGES, PURE_METHODS } from '../order/library-effects';
import { fileOf } from './own-type-names';
import { Receivers } from './receivers';
import { find, isFunction } from './rewrite';
import { Bindings, type Binding, type Use } from './steps/bindings';

type Named = B.Identifier | B.StringLiteral;

export const nameOf = (n: B.Node, computed = false): string | null =>
	computed
		? null
		: n.type === 'Identifier' || n.type === 'StringLiteral'
			? ((n as Named & { name: string }).name ?? (n as B.StringLiteral).value)
			: null;

export class NameIndex {
	protected readonly files: Bindings[];
	/** What each field name is given, and the calls of each method name. */
	protected readonly given = new Map<string, B.Node[]>();
	protected readonly called = new Map<string, B.CallExpression[]>();
	protected readonly methods = new Map<string, B.Function[]>();
	/** The binding of each function, and the function each constant names. */
	protected readonly owners = new Map<B.Node, Binding>();
	protected readonly stores = new Map<B.Node, B.AssignmentExpression>();
	protected readonly calls = new Map<B.Node, B.CallExpression>();
	protected readonly loops = new Map<B.Node, B.Node>();

	private readonly homes: ImportHomes;
	private receivers: Receivers | null = null;

	constructor(private readonly whole: Project) {
		this.files = whole.files.map((f) => new Bindings(f.program));
		this.homes = new ImportHomes(
			whole.files.map((f) => f.program),
			this.files,
			(source) => fileOf(whole.files, source)?.program,
		);
		for (const { program } of whole.files)
			for (const n of find(program, (_): _ is B.Node => true)) this.read(n);
		for (const all of this.files)
			for (const b of all.all()) {
				const f = this.functionOf(b);
				if (f) this.owners.set(f, b);
			}
	}

	private read(n: B.Node): void {
		const put = <T>(map: Map<string, T[]>, name: string | null, v: T): void => {
			if (name) map.set(name, [...(map.get(name) ?? []), v]);
		};
		if (n.type === 'CallExpression' || n.type === 'NewExpression') {
			const c = plain(n.callee);
			this.calls.set(c, n as B.CallExpression);
			if (c.type === 'MemberExpression')
				put(this.called, nameOf(c.property, c.computed), n as B.CallExpression);
		} else if (n.type === 'AssignmentExpression') {
			this.stores.set(n.left, n);
			if (n.left.type === 'MemberExpression')
				put(this.given, nameOf(n.left.property, n.left.computed), n);
		} else if (n.type === 'ForOfStatement' && n.left.type === 'VariableDeclaration') {
			for (const d of n.left.declarations) this.loops.set(d, n.right);
		} else if (n.type === 'ObjectProperty') put(this.given, nameOf(n.key, n.computed), n.value);
		else if (n.type === 'ClassProperty' && n.value)
			put(this.given, nameOf(n.key, n.computed), n.value);
		else if (n.type === 'ClassMethod' || n.type === 'ObjectMethod')
			put(this.methods, nameOf(n.key, n.computed), n);
	}

	/** What an identifier stands for, in the file that declares it. */
	binding(e: B.Node): Binding | null {
		for (const all of this.files) {
			const b = all.of(e);
			if (!b || b.kind !== 'import') {
				if (b) return b;
				continue;
			}
			return this.homes.declared(b);
		}
		return null;
	}

	/** Whether a name is TypeScript's own, not one the program declares. */
	isGlobal(e: B.Node, name: string): boolean {
		return e.type === 'Identifier' && e.name === name && !this.files.some((all) => all.of(e));
	}

	protected functionOf(b: Binding): B.Function | null {
		if (b.node.type === 'FunctionDeclaration') return b.node;
		const init = b.node.type === 'VariableDeclarator' && b.node.init ? plain(b.node.init) : null;
		return init && isFunction(init) ? init : null;
	}

	/** `Math.f(...)`: the name of the function. */
	mathOf(e: B.Node): string | null {
		if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return null;
		const { object, property, computed } = e.callee;
		return this.isGlobal(object, 'Math') ? nameOf(property, computed) : null;
	}

	/** The function of the program that a call runs. */
	target(e: B.CallExpression): B.Function | null {
		const c = plain(e.callee);
		if (c.type === 'Identifier') {
			const b = this.binding(c);
			return b && this.functionOf(b);
		}
		const name = c.type === 'MemberExpression' ? nameOf(c.property, c.computed) : null;
		const found = (name && this.methods.get(name)) || [];
		const [f] = found;
		if (!f || found.length > 1 || c.type !== 'MemberExpression') return null;
		return this.isOwn(c.object, name as string, f) ? f : null;
	}

	/**
	 * Whether a method of a name is the program's own: `Math.max(...)` and `this.items.push(...)` are
	 * the library's, though a class has a `max` or a `push` too.
	 */
	private isOwn(object: B.Node, name: string, f: B.Function): boolean {
		const at = plain(object);
		if (at.type === 'Identifier' && !this.files.some((all) => all.of(at))) return false;
		if (!PURE_METHODS.has(name) && !CHANGES.test(name)) return true;
		this.receivers ??= new Receivers(this.whole, true);
		const of = this.receivers.of(at);
		if (!of || of === 'other') return false;
		const m = this.receivers.declaring(of, name)?.m;
		return m === f || /^TS/.test(m?.type ?? '');
	}

	/** What `for (const x of xs)` goes through, by the declarator of `x`. */
	listOf(d: B.Node): B.Node | null {
		return this.loops.get(d) ?? null;
	}

	/** The one getter with a name. */
	getter(name: string): B.Function | null {
		const found = (this.methods.get(name) ?? []).filter((f) => (f as B.ClassMethod).kind === 'get');
		return found.length === 1 ? (found[0] as B.Function) : null;
	}

	/** The expressions a function gives back. */
	results(f: B.Function): B.Node[] {
		if (f.body.type !== 'BlockStatement') return [f.body];
		return find(
			f.body,
			(n): n is B.ReturnStatement => n.type === 'ReturnStatement' && !!n.argument,
			(n) => !isFunction(n),
		).map((r) => r.argument as B.Expression);
	}

	/** The calls of a function by its name. */
	protected callsOf(f: B.Function): B.CallExpression[] {
		if (f.type === 'ClassMethod' || f.type === 'ObjectMethod') {
			const name = nameOf(f.key, f.computed);
			return (name && this.methods.get(name)?.length === 1 && this.called.get(name)) || [];
		}
		const owner = this.owners.get(f);
		if (!owner) return [];
		return this.usesOf(owner).flatMap((u) => this.calls.get(u.id) ?? []);
	}

	/** Every use of a name, those in the files that import it included. */
	protected usesOf(owner: Binding): Use[] {
		return this.files.flatMap((all) =>
			[...all.all()].filter((b) => this.stands(b, owner)).flatMap((b) => b.uses),
		);
	}

	private stands(b: Binding, owner: Binding): boolean {
		if (b === owner) return true;
		if (b.node.type !== 'ImportSpecifier' || nameOf(b.node.imported) !== owner.name) return false;
		return this.files.some((all) => all.top.get(owner.name) === owner);
	}
}
