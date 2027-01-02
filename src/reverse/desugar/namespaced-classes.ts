// Classes that are members of an object, as programs had them before modules:
//
//   App.models.User = function (name) { this.name = name; };
//   App.models.User.prototype.greet = function () { ... };
//   new App.models.User('Ann');
//
// VBA knows a class by one name, so it is declared under the last part of its own, `function
// User(name) { ... }`, and what names it says `User`. The member stays where something may ask for it
// in another way.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { NameAllocator } from '../names-alloc';
import { declared, type HandFile } from './files';
import { usesThis } from './object-members';
import { find, id, rewrite, run, store } from './rewrite';
import { Bindings } from './steps/bindings';

type Made = B.FunctionExpression | B.ClassExpression;

interface Path {
	readonly text: string;
	readonly root: B.Identifier;
	readonly last: string;
}

/** `App.models.User` as its parts, when all are names. */
function pathOf(e: B.Node): Path | null {
	if (e.type === 'Identifier') return { text: e.name, root: e, last: e.name };
	if (e.type !== 'MemberExpression' || e.computed || e.property.type !== 'Identifier') return null;
	const from = pathOf(e.object);
	const last = e.property.name;
	return from && last !== 'prototype'
		? { text: `${from.text}.${last}`, root: from.root, last }
		: null;
}

const isMade = (e: B.Node): e is Made =>
	e.type === 'ClassExpression' || (e.type === 'FunctionExpression' && !e.async && !e.generator);

export function namespacedClasses(files: readonly HandFile[], names: NameAllocator): void {
	const taken = new Set<string>();
	for (const { program } of files)
		for (const b of new Bindings(program).all()) taken.add(b.name.toLowerCase());
	for (const { program } of files)
		if (find(program, isMade).length) new Namespaces(program, names, taken).run();
}

class Namespaces {
	private readonly all: Bindings;
	/** How often each member gets a value, and the ones that `new` or `.prototype` asks for. */
	private readonly stores = new Map<string, number>();
	private readonly created = new Set<string>();
	/** `new kinds[name](...)`: a member that is found while the program runs. */
	private isOpen = false;
	/** The name of each class now, by its path. */
	private readonly named = new Map<string, string>();

	constructor(
		private readonly program: B.Program,
		private readonly names: NameAllocator,
		private readonly taken: Set<string>,
	) {
		this.all = new Bindings(program);
		for (const n of find(program, (_): _ is B.Node => true)) this.read(n);
	}

	private pathAt(e: B.Node): Path | null {
		const p = e.type === 'MemberExpression' ? pathOf(e) : null;
		const b = p && this.all.of(p.root);
		if (!p || !b || b.fn || b.kind === 'import' || /^(?:exports|module)$/.test(b.name)) return null;
		return p;
	}

	private read(n: B.Node): void {
		if (n.type === 'AssignmentExpression') {
			const p = this.pathAt(n.left);
			if (p) this.stores.set(p.text, (this.stores.get(p.text) ?? 0) + 1);
		}
		let of: B.Node | null = null;
		if (n.type === 'NewExpression') of = plain(n.callee);
		else if (n.type === 'MemberExpression' && (n.property as B.Identifier).name === 'prototype')
			of = plain(n.object);
		if (of?.type === 'MemberExpression' && of.computed) this.isOpen = true;
		const p = of && this.pathAt(of);
		if (p) this.created.add(p.text);
	}

	run(): void {
		const kept = new Map<B.Statement, B.Statement>();
		const body = this.program.body.flatMap((s): B.Statement[] => {
			const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
			if (e?.type === 'AssignmentExpression' && e.operator === '=') {
				const p = this.pathAt(e.left);
				const made = plain(e.right);
				if (!p || this.stores.get(p.text) !== 1 || !this.isClass(p.text, p.last, made)) return [s];
				const d = this.declare(p.text, p.last, made, s);
				kept.set(d, run(store(e.left as B.MemberExpression, id(this.named.get(p.text) as string))));
				return [d];
			}
			const d = declared(s);
			if (d.type !== 'VariableDeclaration') return [s];
			return [...d.declarations.flatMap((v) => this.inLiteral(v.init, nameIn(v.id), s)), s];
		});
		if (!this.named.size) return;
		this.program.body = body;
		rewrite(this.program, (n) => {
			const path = n.type === 'MemberExpression' ? this.pathAt(n)?.text : undefined;
			const name = path === undefined ? undefined : this.named.get(path);
			return name === undefined ? undefined : Object.assign(id(name), { loc: n.loc ?? null });
		});
		// A member that is asked for by way of its object is still there.
		const paths = new Map([...this.named].map(([path, name]) => [name, path]));
		this.program.body = this.program.body.flatMap((s) => {
			const stays = kept.get(s);
			if (!stays) return [s];
			return this.isAsked(paths.get(nameIn((s as B.ClassDeclaration).id) ?? '') ?? '')
				? [s, stays]
				: [s];
		});
	}

	/** `var shapes = { Point: function (x) { this.x = x; } }`: the classes, which the object then names. */
	private inLiteral(
		e: B.Node | null | undefined,
		path: string | null,
		s: B.Statement,
	): B.Statement[] {
		const o = e && plain(e);
		if (o?.type !== 'ObjectExpression' || path === null) return [];
		return o.properties.flatMap((p): B.Statement[] => {
			const key = p.type === 'ObjectProperty' && !p.computed ? nameIn(p.key) : null;
			if (p.type !== 'ObjectProperty' || key === null) return [];
			const at = `${path}.${key}`;
			const made = plain(p.value);
			if (!isMade(made) || this.stores.has(at) || !this.isClass(at, key, made))
				return this.inLiteral(p.value, at, s);
			const d = this.declare(at, key, made, s);
			p.value = id(this.named.get(at) as string);
			return [d];
		});
	}

	private isClass(path: string, last: string, made: B.Node): made is Made {
		if (this.named.has(path) || !isMade(made)) return false;
		if (made.type === 'ClassExpression') return true;
		const isAsked = this.created.has(path) || (this.isOpen && /^[A-Z]/.test(last));
		return isAsked && (usesThis(made.body) || (this.created.has(path) && !made.body.body.length));
	}

	private declare(path: string, last: string, made: Made, s: B.Statement): B.Statement {
		const own = made.id?.name ?? last;
		const isFree = !this.taken.has(own.toLowerCase());
		const name = isFree ? own : this.names.fresh(own);
		this.taken.add(name.toLowerCase());
		this.named.set(path, name);
		// (`shapes.Square = function ...` gives a function no name, `{ Square: function ... }` does.)
		const said = made.id || s.type !== 'ExpressionStatement' ? own : '';
		if (name !== said) (made.body as Named).named = said;
		const type = made.type === 'ClassExpression' ? 'ClassDeclaration' : 'FunctionDeclaration';
		return { ...made, type, id: id(name), loc: s.loc ?? null } as unknown as B.Statement;
	}

	/** Whether an object that holds the member is used as a whole: given to something, or walked through. */
	private isAsked(path: string): boolean {
		const parts = path.split('.').slice(0, -1);
		const holders = new Set(parts.map((_, i) => parts.slice(0, i + 1).join('.')));
		let isFound = false;
		rewrite(this.program, (n, parent, key) => {
			const at =
				n.type === 'Identifier'
					? n.name
					: n.type === 'MemberExpression'
						? this.pathAt(n)?.text
						: null;
			if (!at || !holders.has(at) || !parent) return;
			if (n.type === 'Identifier' && (key === 'property' || key === 'key' || key === 'id')) return;
			if (parent.type === 'MemberExpression' && key === 'object' && !parent.computed) return;
			if (parent.type === 'AssignmentExpression' && key === 'left') return;
			// `var App = App || {};`
			if (parent.type === 'LogicalExpression') return;
			isFound = true;
		});
		return isFound;
	}
}

type Named = B.Node & { named?: string };

const nameIn = (e: B.Node | null | undefined): string | null =>
	e?.type === 'Identifier' ? e.name : null;
