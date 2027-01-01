// `const Named = (Base) => class extends Base { ... }` and `class Item extends Counted(Named(Thing))`:
// a function that adds members to the class it is given. VBA has no classes as values, but what such
// a call makes is known: each becomes a class of the file, `class NamedThing extends Thing { ... }`,
// which then is written as any other class with a base.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { declared, type HandFile, type Project } from './files';
import { NameIndex } from './name-index';
import { needs } from './needs';
import { copyOf, find, id, isFunction, type Made } from './rewrite';

interface Mixin {
	readonly name: string;
	readonly file: HandFile;
	readonly made: B.Class;
}

export function mixins(project: Project): void {
	const found = new Map<B.Node, Mixin>();
	for (const file of project.files)
		for (const s of file.program.body) {
			const m = mixinOf(file, s);
			if (m) found.set(m[0], m[1]);
		}
	if (found.size) new Mixins(project, found).apply();
}

/** The declaration and the class of a function that extends its one argument. */
function mixinOf(file: HandFile, s: B.Statement): [B.Node, Mixin] | null {
	const d = declared(s);
	const v =
		d.type === 'VariableDeclaration' && d.declarations.length === 1 ? d.declarations[0] : null;
	const f = d.type === 'FunctionDeclaration' ? d : v?.init ? plain(v.init) : null;
	const named = d.type === 'FunctionDeclaration' ? d.id : v?.id;
	if (!f || !isFunction(f) || named?.type !== 'Identifier') return null;
	const [base] = f.params;
	if (f.params.length !== 1 || base?.type !== 'Identifier') return null;
	const made = classOf(f.body);
	if (made?.superClass?.type !== 'Identifier' || made.superClass.name !== base.name) return null;
	// The class as a value (`Base.name`) is not known inside.
	const uses = find(
		made.body,
		(n): n is B.Identifier => n.type === 'Identifier' && n.name === base.name,
	);
	return uses.length ? null : [v ?? d, { name: named.name, file, made }];
}

/** `class ...`, `{ return class ... }` or `{ class X ... return X; }`. */
function classOf(body: B.Node): B.Class | null {
	const e = plain(body);
	if (e.type === 'ClassExpression') return e;
	if (e.type !== 'BlockStatement') return null;
	const [one, two, more] = e.body;
	if (one?.type === 'ReturnStatement' && one.argument) return classOf(one.argument);
	if (one?.type !== 'ClassDeclaration' || two?.type !== 'ReturnStatement' || more) return null;
	const given = two.argument && plain(two.argument);
	return given?.type === 'Identifier' && given.name === one.id?.name ? one : null;
}

class Mixins {
	private readonly index: NameIndex;
	/** The classes made so far, by mixin and base. */
	private readonly made = new Map<string, string>();
	private readonly classes = new Map<string, B.Class>();

	constructor(
		private readonly project: Project,
		private readonly found: ReadonlyMap<B.Node, Mixin>,
	) {
		this.index = new NameIndex(project);
		for (const c of project.classes()) this.classes.set(c.name, c.node);
	}

	apply(): void {
		for (const file of this.project.files) {
			// (A class that is made can add imports to the file on the way.)
			const now = new Map([...file.program.body].map((s) => [s, this.statement(file, s)]));
			file.program.body = file.program.body.flatMap((s) => now.get(s) ?? [s]);
		}
		for (const [node, { name, file }] of this.found) this.drop(file, node, name);
	}

	private statement(file: HandFile, s: B.Statement): B.Statement[] {
		const d = declared(s);
		const before: B.Statement[] = [];
		if (d.type === 'ClassDeclaration' && d.superClass) {
			const base = this.baseOf(file, d.superClass, before);
			if (base !== null) d.superClass = id(base);
			return [...before, s];
		}
		// `const Both = Counted(Named(Thing))`.
		const v = d.type === 'VariableDeclaration' && d.kind === 'const' ? d.declarations[0] : null;
		if (!v?.init || v.id.type !== 'Identifier') return [s];
		const base = this.baseOf(file, v.init, before);
		if (base === null) return [s];
		const cls = {
			type: 'ClassDeclaration',
			id: id(v.id.name),
			superClass: id(base),
			body: { type: 'ClassBody', body: [] },
			from: v.loc,
		} as unknown as B.ClassDeclaration;
		this.classes.set(v.id.name, cls);
		const isExported = s.type === 'ExportNamedDeclaration';
		return [...before, isExported ? { ...s, declaration: cls } : cls];
	}

	/** The name of the class that an expression gives, or null for one that is no mixin's. */
	private baseOf(file: HandFile, node: B.Node, out: B.Statement[], depth = 0): string | null {
		const e = plain(node);
		if (e.type === 'Identifier') return depth ? e.name : null;
		if (e.type !== 'CallExpression' || e.arguments.length !== 1 || depth > 50) return null;
		const c = plain(e.callee);
		const b = c.type === 'Identifier' ? this.index.binding(c) : null;
		const mixin = b && this.found.get(b.node);
		const base = mixin && this.baseOf(file, e.arguments[0]!, out, depth + 1);
		if (!mixin || base === null || base === undefined) return null;
		const key = `${mixin.name} ${base}`;
		const known = this.made.get(key);
		if (known) return known;
		const name = this.project.names.fresh(mixin.name + base);
		this.made.set(key, name);
		const cls = {
			...copyOf(mixin.made),
			type: 'ClassDeclaration',
			id: id(name),
			superClass: id(base),
			superTypeParameters: null,
			superTypeArguments: null,
			from: node.loc,
		} as unknown as Made & B.ClassDeclaration;
		this.passOn(cls, base);
		this.classes.set(name, cls);
		needs(this.project, mixin.file, file, [cls.body]);
		this.project.note(
			file,
			node,
			`${mixin.name} adds members to a class, which VBA has no form for: ${name} is that class with them`,
		);
		out.push(cls);
		return name;
	}

	/** `constructor(...args) { super(...args); }`, which takes what the constructor of the base takes. */
	private passOn(cls: B.Class, base: string): void {
		const made = constructorOf(cls);
		const [rest] = made?.params ?? [];
		if (!made || made.params.length !== 1 || rest?.type !== 'RestElement') return;
		const args = rest.argument;
		if (args.type !== 'Identifier') return;
		const uses = find(
			made.body,
			(n): n is B.Identifier => n.type === 'Identifier' && n.name === args.name,
		);
		const call = find(
			made.body,
			(n): n is B.CallExpression => n.type === 'CallExpression' && n.callee.type === 'Super',
		)[0];
		const [given] = call?.arguments ?? [];
		if (!call || uses.length !== 1 || given?.type !== 'SpreadElement' || given.argument !== uses[0])
			return;
		const params = this.paramsOf(base);
		if (!params) return;
		made.params = params;
		call.arguments = params.map((p) =>
			id(((p.type === 'AssignmentPattern' ? p.left : p) as B.Identifier).name),
		);
	}

	/** The parameters of the constructor that `new name()` runs, if each is a plain one. */
	private paramsOf(name: string, depth = 0): (B.Identifier | B.AssignmentPattern)[] | null {
		const cls = this.classes.get(name);
		if (!cls || depth > 50) return null;
		const made = constructorOf(cls);
		if (!made)
			return cls.superClass?.type === 'Identifier'
				? this.paramsOf(cls.superClass.name, depth + 1)
				: [];
		const out = made.params.map((p) => copyOf(p.type === 'TSParameterProperty' ? p.parameter : p));
		const isPlain = (p: B.Node): p is B.Identifier | B.AssignmentPattern =>
			p.type === 'Identifier' || (p.type === 'AssignmentPattern' && p.left.type === 'Identifier');
		return out.every(isPlain) ? out : null;
	}

	/** Takes out a mixin that nothing names any more, with the imports of it. */
	private drop(file: HandFile, node: B.Node, name: string): void {
		const isUse = (n: B.Node): n is B.Identifier => n.type === 'Identifier' && n.name === name;
		const isOwn = (s: B.Statement): boolean => {
			const d = declared(s);
			return d === node || (d.type === 'VariableDeclaration' && d.declarations[0] === node);
		};
		const used = this.project.files.some((f) =>
			f.program.body.some(
				(s) => s.type !== 'ImportDeclaration' && !isOwn(s) && find(s, isUse).length > 0,
			),
		);
		if (used) return;
		file.program.body = file.program.body.filter((s) => !isOwn(s));
		for (const f of this.project.files)
			for (const s of f.program.body)
				if (s.type === 'ImportDeclaration')
					s.specifiers = s.specifiers.filter((x) => x.local.name !== name);
	}
}

const constructorOf = (c: B.Class): B.ClassMethod | undefined =>
	c.body.body.find((m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor');
