// Functions that make a class of an object, as libraries had them before `class`:
//
//   Model.extend = function (props) { var Parent = this; var Child = function () { ... }; ...; return Child; };
//   var Todo = Model.extend({ title: function () { ... } });
//
// VBA has no classes as values, but what each call makes is known: the statements of the function
// stand in the file, once for each call, with what it was given. constructor-functions.ts reads them.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { NameAllocator } from '../names-alloc';
import { isMember, memberName, nameOf } from './constructor-bodies';
import { Expansion, type Written } from './factory-calls';
import { assignmentOf } from './factory-parts';
import {
	exportsOf,
	isFactory,
	pathOf,
	standsAnywhere,
	writtenIn,
	tidied,
	unshared,
} from './factory-files';
import { declared, moduleName, type HandFile } from './files';
import { find, id, keyName, member, rewrite, run, store } from './rewrite';

class Factories {
	/** What each name stands for that makes classes. */
	private readonly made = new Map<string, Written>();
	/** The class that a name other than its own stands for. */
	private readonly classes = new Map<string, string>();
	private readonly definitions = new Set<B.Node>();
	/** What `Child.__super__` is the prototype of. */
	private readonly bases = new Map<string, string>();
	isUsed = false;

	private readonly written: ReadonlySet<string>;

	constructor(
		private readonly program: B.Program,
		private readonly names: NameAllocator,
	) {
		this.written = writtenIn(program);
	}

	run(): void {
		const before = this.program.body;
		const queue = [...before];
		const out: B.Statement[] = [];
		for (let budget = before.length + 100_000; queue.length && budget > 0; budget--) {
			const s = queue.shift() as B.Statement;
			const made = this.define(s) ? null : this.expanded(s);
			if (made) queue.unshift(...made);
			else out.push(s);
		}
		if (!this.isUsed) return;
		this.program.body = out;
		rewrite(this.program, (n, parent, key) => {
			// `new App.Todo()` of `App.Todo = Model.extend({ ... });`
			const isGiven = key === 'left' && parent?.type === 'AssignmentExpression';
			const own = isMember(n) && !isGiven ? this.classes.get(pathOf(n) ?? '') : undefined;
			if (own) return id(own);
			const base = isMember(n) && memberName(n) === '__super__' && pathOf(n.object);
			const of = base ? this.bases.get(base) : undefined;
			return of ? member(id(of), 'prototype') : undefined;
		});
	}

	/** Notes the factories that a statement declares or gives another name. */
	private define(s: B.Statement): boolean {
		const d = declared(s);
		const note = (
			name: string | null,
			f: Written,
			at: B.Statement | B.VariableDeclarator,
		): true => {
			if (name) this.made.set(name, f);
			this.definitions.add(at);
			return true;
		};
		if (d.type === 'FunctionDeclaration' && d.id && isFactory(d)) return note(d.id.name, d, s);
		if (d.type === 'ClassDeclaration' && d.id)
			for (const m of d.body.body)
				if (m.type === 'ClassMethod' && m.static && isFactory(m)) {
					this.made.set(`${d.id.name}.${keyName(m) ?? ''}`, m);
					this.definitions.add(m);
				}
		if (d.type === 'VariableDeclaration') {
			// `var Class = { create: function (methods) { ... } };`
			for (const v of d.declarations)
				for (const p of v.init?.type === 'ObjectExpression' ? v.init.properties : []) {
					const f = p.type === 'ObjectProperty' ? plain(p.value) : p;
					if (!isFactory(f as B.Node)) continue;
					this.made.set(`${nameOf(v.id) ?? ''}.${keyName(p) ?? ''}`, f as Written);
					this.definitions.add(p);
				}
			const found = d.declarations.filter((v) => {
				const f = v.init ? this.factoryOf(v.init) : null;
				return f && note(nameOf(v.id), f, v);
			});
			return found.length === d.declarations.length;
		}
		// `Model.extend = View.extend = extend;`
		const targets: (string | null)[] = [];
		let a = assignmentOf(s);
		let value: B.Expression | null = null;
		while (a) {
			targets.push(pathOf(a.left));
			value = plain(a.right) as B.Expression;
			a = assignmentOf({ type: 'ExpressionStatement', expression: value } as B.Statement);
		}
		const f = value && this.factoryOf(value);
		if (!f || !targets.every((t) => t !== null)) return false;
		for (const t of targets) this.made.set(t as string, f);
		return note(null, f, s);
	}

	private factoryOf(e: B.Node): Written | null {
		const value = plain(e);
		if (isFactory(value)) return value;
		return this.made.get(this.named(pathOf(value)) ?? '') ?? null;
	}

	/** `App.Model.extend` as `Model.extend`, where `App.Model` is the class Model. */
	private named(path: string | null): string | null {
		if (!path) return null;
		const at = path.lastIndexOf('.');
		const of = this.classes.get(path.slice(0, Math.max(at, 0)));
		return of ? of + path.slice(at) : path;
	}

	/** The statements that a declaration stands for when a factory makes its value. */
	private expanded(s: B.Statement): B.Statement[] | null {
		const d = declared(s);
		if (d.type === 'VariableDeclaration') {
			const isCall = (v: B.VariableDeclarator): boolean => !!v.init && !!this.calledIn(v.init);
			if (!d.declarations.some(isCall)) return null;
			if (d.declarations.length > 1)
				return d.declarations.map((v) => {
					const own = { ...d, declarations: [v] } as B.VariableDeclaration;
					return d === s ? own : ({ ...s, declaration: own } as B.Statement);
				});
			const [v] = d.declarations as [B.VariableDeclarator];
			const name = nameOf(v.id);
			const made = name && this.call(v.init as B.Expression, name, s);
			if (!made) return null;
			if (d === s) return made;
			// `export const Todo = Model.extend({ ... });`
			const local = { type: 'Identifier', name } as B.Identifier;
			const specifier = { type: 'ExportSpecifier', local, exported: { ...local } };
			const given = { type: 'ExportNamedDeclaration', specifiers: [specifier], source: null };
			return [...made, given as unknown as B.Statement];
		}
		const a = assignmentOf(s);
		const path = pathOf(a?.left);
		if (!a || !path || !isMember(a.left) || !this.calledIn(a.right)) return null;
		const last = path.slice(path.lastIndexOf('.') + 1);
		const isOwnName = /^[A-Z]/.test(last) && !this.isTaken(last);
		const name = isOwnName ? last : this.names.fresh(last === 'exports' ? 'Made' : last);
		const made = this.call(a.right, name, s);
		if (!made) return null;
		this.classes.set(path, name);
		return [...made, { ...run(store(a.left, id(name))), loc: s.loc ?? null }];
	}

	private isTaken(name: string): boolean {
		const isIt = (n: B.Node): n is B.Node =>
			n.type === 'VariableDeclarator' ||
			n.type === 'FunctionDeclaration' ||
			n.type === 'ClassDeclaration';
		return find(this.program, isIt).some(
			(n) => nameOf((n as B.VariableDeclarator).id)?.toLowerCase() === name.toLowerCase(),
		);
	}

	private calledIn(e: B.Expression): { call: B.CallExpression; f: Written } | null {
		const c = plain(e);
		if (c.type !== 'CallExpression') return null;
		const callee = plain(c.callee);
		// `(function (Base, props) { ... })(Shape, { ... })`; class-wrappers.ts reads it with names alone.
		const isOpen = c.arguments.some((a) => nameOf(a) === null);
		const f =
			isOpen && isFactory(callee) ? callee : this.made.get(this.named(pathOf(callee)) ?? '');
		return f ? { call: c, f } : null;
	}

	private call(e: B.Expression, name: string, at: B.Statement): B.Statement[] | null {
		const found = this.calledIn(e);
		if (!found) return null;
		const { callee, arguments: args } = found.call;
		const path = isMember(callee) ? pathOf(callee.object) : null;
		const on = path ? id(this.classes.get(path) ?? path) : null;
		if (path?.includes('.') && !this.classes.has(path)) return null;
		const given = args.map((g) => {
			const of = this.classes.get(pathOf(g) ?? '');
			return of ? id(of) : g;
		});
		const made = new Expansion(this.program, this.names, found.f, name, on, this.written).of(given);
		if (!made) return null;
		this.isUsed = true;
		if (made.base) this.bases.set(name, made.base);
		for (const from of made.inherits)
			for (const [key, f] of [...this.made])
				if (key.startsWith(`${from}.`)) this.made.set(name + key.slice(from.length), f);
		for (const s of made.body) s.loc = at.loc ?? null;
		return made.body;
	}

	/** Gives a name of the file what another file says of it. */
	know(name: string, f: Written): void {
		this.made.set(name, f);
	}

	/** What a name of the file, or a member of it, makes classes with: `['.extend', f]`. */
	known(name: string): [string, Written][] {
		return [...this.made].flatMap(([key, f]): [string, Written][] =>
			key === name || key.startsWith(`${name}.`) ? [[key.slice(name.length), f]] : [],
		);
	}

	/** Whether something still calls one of them. */
	get isCalled(): boolean {
		return find(this.program, (n): n is B.CallExpression => n.type === 'CallExpression').some((n) =>
			this.calledIn(n),
		);
	}

	/** Drops the factories, which nothing calls any more, and what only they used. */
	tidy(): void {
		const inside = new Set<string>();
		for (const d of this.definitions)
			for (const n of find(d, (x): x is B.Identifier => x.type === 'Identifier'))
				inside.add(n.name);
		if (this.definitions.size) tidied(this.program, this.definitions, inside);
	}
}

/** What the files give each other, and the order to read them in: what a file imports comes first. */
class Linked {
	private readonly all: Map<HandFile, Factories>;
	private readonly done = new Set<HandFile>();

	constructor(
		private readonly files: readonly HandFile[],
		names: NameAllocator,
	) {
		this.all = new Map(files.map((f) => [f, new Factories(f.program, names)]));
	}

	run(): void {
		for (const f of this.files) this.read(f);
		const all = [...this.all.values()];
		if (!all.some((f) => f.isUsed) || all.some((f) => f.isCalled)) return;
		for (const f of all) f.tidy();
		unshared(this.files);
	}

	private read(file: HandFile): void {
		if (this.done.has(file)) return;
		this.done.add(file);
		const own = this.all.get(file) as Factories;
		for (const s of file.program.body) {
			if (s.type !== 'ImportDeclaration') continue;
			const from = this.files.find(
				(f) => f !== file && moduleName(f.fileName) === moduleName(s.source.value),
			);
			if (!from) continue;
			this.read(from);
			const given = exportsOf(from.program);
			for (const x of s.specifiers)
				for (const [name, local] of given) {
					const asked =
						x.type === 'ImportDefaultSpecifier'
							? 'default'
							: x.type === 'ImportSpecifier'
								? nameOf(x.imported)
								: null;
					if (asked !== null && asked !== name) continue;
					const here = asked === null ? `${x.local.name}.${name}` : x.local.name;
					for (const [rest, f] of (this.all.get(from) as Factories).known(local))
						if (standsAnywhere(f, from.program)) own.know(here + rest, f);
				}
		}
		own.run();
	}
}

export function classFactories(files: readonly HandFile[], names: NameAllocator): void {
	new Linked(files, names).run();
}
