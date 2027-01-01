// What a function, a class or an enum has of its own besides: `greet.calls = 0`, the properties that
// `Object.assign(greet, { calls: 0 })` gives it, and what a namespace with its name adds. VBA has no
// place for them but the module, so each is a variable or a procedure there, `greet_calls`.
import type * as B from '@babel/types';
import { namesOf } from '../exports-file';
import { declared, type HandFile, type Project } from './files';
import { NameIndex, nameOf } from './name-index';
import { exported, find, id, isFunction, rewrite, variable } from './rewrite';
import { spanOf } from '../source';
import { Bindings, type Binding } from './steps/bindings';

type Members = Map<string, string>;
type Space = B.TSModuleDeclaration & { id: B.Identifier; body: B.TSModuleBlock };

const isSpace = (s: B.Statement): s is Space =>
	s.type === 'TSModuleDeclaration' &&
	s.id.type === 'Identifier' &&
	!s.declare &&
	s.body?.type === 'TSModuleBlock';

export function memberVariables(project: Project): void {
	const own = new Map<HandFile, Map<string, Members>>();
	for (const file of project.files) own.set(file, takeSpaces(project, file));
	new MemberVariables(project, own).apply();
}

/** Writes what is in a namespace beside the declaration that it adds to. */
function takeSpaces(project: Project, { program }: HandFile): Map<string, Members> {
	const out = new Map<string, Members>();
	program.body = program.body.flatMap((s): B.Statement[] => {
		const d = declared(s);
		if (!isSpace(d)) return [s];
		const members = out.get(d.id.name) ?? new Map<string, string>();
		out.set(d.id.name, members);
		const { body } = d.body;
		const inner = new Bindings({ type: 'Program', body } as unknown as B.Program);
		for (const x of body)
			for (const name of namesOf(declared(x)))
				if (!members.has(name)) members.set(name, project.names.fresh(`${d.id.name}_${name}`));
		const renamed = new Map<B.Node, string>();
		for (const [name, b] of inner.top) {
			const to = members.get(name);
			for (const u of to ? b.uses : []) renamed.set(u.id, to as string);
		}
		for (const x of body) {
			rewrite({ type: 'BlockStatement', body: [x] } as unknown as B.Node, (n) => {
				const to = renamed.get(n);
				if (to) return Object.assign(id(to), { loc: n.loc });
				if (n.type === 'ObjectProperty' && renamed.has(n.value)) n.shorthand = false;
				if (n.type === 'TSTypeReference' && n.typeName.type === 'Identifier')
					n.typeName.name = members.get(n.typeName.name) ?? n.typeName.name;
				return undefined;
			});
			rename(declared(x), members);
		}
		return body.map((x) =>
			namesOf(declared(x)).length && declared(x) === x ? exported(x as B.Declaration) : x,
		);
	});
	return out;
}

/** Gives the names that a statement declares their new ones. */
function rename(d: B.Statement, members: Members): void {
	const ids =
		d.type === 'VariableDeclaration' ? d.declarations.map((v) => v.id) : 'id' in d ? [d.id] : [];
	for (const i of ids as B.Node[])
		if (i?.type === 'Identifier') i.name = members.get(i.name) ?? i.name;
}

class MemberVariables extends NameIndex {
	private readonly of = new Map<Binding, Members>();

	constructor(
		private readonly project: Project,
		private readonly spaces: ReadonlyMap<HandFile, ReadonlyMap<string, Members>>,
	) {
		super(project);
	}

	apply(): void {
		this.project.files.forEach((file, i) => {
			const { top } = this.files[i] as Bindings;
			for (const [name, members] of this.spaces.get(file) ?? []) {
				const owner = top.get(name);
				if (owner) this.of.set(owner, members);
			}
			this.lists(file);
		});
		if (this.of.size) for (const file of this.project.files) this.uses(file);
		for (const file of this.project.files) this.report(file);
	}

	/** What is left of them: a function made more than once, or handed on with its properties. */
	private report({ program, bag }: HandFile): void {
		const lost = (b: Binding): string =>
			`${b.name} is a function with properties of its own, which VBA has no form for`;
		const members = find(
			program,
			(n): n is B.MemberExpression => n.type === 'MemberExpression' && !n.computed,
		);
		for (const n of find(
			program,
			(x): x is B.AssignmentExpression => x.type === 'AssignmentExpression',
		)) {
			const b = n.left.type === 'MemberExpression' ? this.binding(n.left.object) : null;
			if (b && this.holdsFunction(b))
				bag.error(
					'subset',
					`${lost(b)} where the function is made again or given to something else: keep them in an object or a class`,
					spanOf(n),
				);
		}
		for (const [b, names] of this.of) {
			const isCalled = (u: Binding['uses'][number]): boolean =>
				(u.parent as B.CallExpression).callee === u.id ||
				(u.parent as B.MemberExpression).object === u.id;
			if (!this.holdsFunction(b) || this.usesOf(b).every(isCalled)) continue;
			const read = members.find((m) => names.has(nameOf(m.property) ?? ''));
			if (read)
				bag.warning(
					'subset',
					`${lost(b)} where another name stands for the function: if this is one of them, write ${b.name}.${nameOf(read.property)}`,
					spanOf(read),
				);
		}
	}

	/** Every list of statements that may give a function a property. */
	private lists({ program }: HandFile): void {
		const blocks = find(program, (n): n is B.BlockStatement => n.type === 'BlockStatement');
		for (const at of [program, ...blocks]) {
			const isTop = at === program;
			const put = (d: B.VariableDeclaration): B.Statement => (isTop ? exported(d) : d);
			at.body = at.body.flatMap((s): B.Statement[] => {
				const given = this.assigned(s, isTop);
				if (given) return [Object.assign(put(given), { loc: s.loc })];
				return [s, ...this.merged(declared(s), isTop).map(put)];
			});
		}
	}

	/** The function of this scope that a name stands for, when nothing else gets hold of it. */
	private owner(e: B.Node, isTop: boolean): Binding | null {
		const b = e.type === 'Identifier' ? this.binding(e) : null;
		if (!b || (b.fn === null) !== isTop || !this.holdsFunction(b)) return null;
		const isPlain = (u: Binding['uses'][number]): boolean =>
			/^(?:Optional)?(?:Member|Call)Expression$/.test(u.parent.type) &&
			((u.parent as B.CallExpression).callee === u.id ||
				(u.parent as B.MemberExpression).object === u.id);
		return isTop || b.uses.every(isPlain) ? b : null;
	}

	private holdsFunction(b: Binding): boolean {
		if (this.functionOf(b)) return true;
		const init = b.node.type === 'VariableDeclarator' ? b.node.init : null;
		return !!init && this.parts(init) !== null;
	}

	private name(owner: Binding, name: string): string {
		const members = this.of.get(owner) ?? new Map<string, string>();
		this.of.set(owner, members);
		const known = members.get(name) ?? this.project.names.fresh(`${owner.name}_${name}`);
		members.set(name, known);
		return known;
	}

	/** `greet.calls = 0;`, the first of its kind, is a declaration. */
	private assigned(s: B.Statement, isTop: boolean): B.VariableDeclaration | null {
		if (s.type !== 'ExpressionStatement' || s.expression.type !== 'AssignmentExpression')
			return null;
		const { left, right, operator } = s.expression;
		if (operator !== '=' || left.type !== 'MemberExpression') return null;
		const name = nameOf(left.property, left.computed);
		const owner = name ? this.owner(left.object, isTop) : null;
		if (!owner || !name || this.of.get(owner)?.has(name)) return null;
		return variable('let', this.name(owner, name), right);
	}

	/** `Object.assign(f, { calls: 0 })`: the function and its properties. */
	private parts(e: B.Node): { f: B.Expression; properties: B.ObjectProperty[] } | null {
		if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return null;
		const { object, property, computed } = e.callee;
		if (!this.isGlobal(object, 'Object') || nameOf(property, computed) !== 'assign') return null;
		const [f, ...given] = e.arguments;
		if (!f || !isFunction(f)) return null;
		const properties = given.flatMap((g) =>
			g.type === 'ObjectExpression' ? g.properties : [null],
		);
		const isPlain = (p: (typeof properties)[number]): p is B.ObjectProperty =>
			p?.type === 'ObjectProperty' && nameOf(p.key, p.computed) !== null;
		return properties.every(isPlain) ? { f: f as B.Expression, properties } : null;
	}

	private merged(d: B.Statement, isTop: boolean): B.VariableDeclaration[] {
		if (d.type !== 'VariableDeclaration') return [];
		return d.declarations.flatMap((v) => {
			const parts = v.init ? this.parts(v.init) : null;
			const owner = parts ? this.owner(v.id, isTop) : null;
			if (!parts || !owner) return [];
			v.init = parts.f;
			return parts.properties.map((p) =>
				variable('let', this.name(owner, nameOf(p.key) as string), p.value as B.Expression),
			);
		});
	}

	/** `greet.calls` is the variable, wherever `greet` is known. */
	private uses(file: HandFile): void {
		const needed = new Map<HandFile, Set<string>>();
		rewrite(file.program, (n) => {
			const [owner, name] =
				n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression'
					? [n.object, nameOf(n.property, n.computed)]
					: n.type === 'TSQualifiedName'
						? [n.left, n.right.name]
						: [];
			if (owner?.type !== 'Identifier' || !name) return undefined;
			const b = this.binding(owner) ?? this.typeOwner(n, owner);
			const to = b && this.of.get(b)?.get(name);
			if (!b || !to) return undefined;
			const home = this.project.files.find((_, i) => this.files[i]?.top.get(b.name) === b);
			if (home && home !== file) needed.set(home, (needed.get(home) ?? new Set()).add(to));
			return Object.assign(id(to), { loc: n.loc });
		});
		for (const [home, names] of needed) this.project.share(home, file, [...names]);
	}

	/** (The names in a type are no uses of a binding.) */
	private typeOwner(n: B.Node, { name }: B.Identifier): Binding | null {
		if (n.type !== 'TSQualifiedName') return null;
		for (const b of this.of.keys()) if (b.name === name && b.fn === null) return b;
		return null;
	}
}
