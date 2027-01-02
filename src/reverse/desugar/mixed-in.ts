// Methods that are kept apart and copied into what a function makes: `Object.assign(router, methods)`,
// as web frameworks have them, where `router` is often a function itself. VBA has to know every
// member, so each is written where it is copied: `router.use = function (path) { ... }`. A function
// that holds such a method is the `this` of it.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { HandFile, Project } from './files';
import { isMember, memberName } from './methods';
import { nameOf } from './name-index';
import { usesThis } from './object-members';
import { bindsThis, copyOf, find, id, isFunction, keyName, member, rewrite } from './rewrite';
import { run, store, variable } from './rewrite';
import { Bindings, patternNames, type Binding } from './steps/bindings';

type Assigned = {
	readonly s: B.Statement;
	readonly to: B.Expression;
	readonly right: B.Expression;
};

/** `a.b = value;` as a statement. */
function assigned(s: B.Statement): Assigned | null {
	const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
	if (e?.type !== 'AssignmentExpression' || e.operator !== '=') return null;
	return { s, to: e.left as B.Expression, right: plain(e.right) as B.Expression };
}

const isLiteral = (n: B.Node | null | undefined): n is B.ObjectExpression =>
	n?.type === 'ObjectExpression';

const isWhole = (o: B.ObjectExpression): boolean =>
	o.properties.every(
		(p) => keyName(p) !== null && (p.type !== 'ObjectMethod' || p.kind === 'method'),
	);

/** The function that a property of a literal is. */
function functionOf(p: B.Node): B.Function | null {
	if (p.type === 'ObjectMethod') return p;
	const v = p.type === 'ObjectProperty' ? plain(p.value) : null;
	return v && isFunction(v) ? v : null;
}

const hasMethods = (o: B.ObjectExpression): boolean =>
	o.properties.some((p) => functionOf(p) && usesThis(p));

const hasFunctions = (o: B.ObjectExpression): boolean => o.properties.some((p) => functionOf(p));

/** A method of a literal as a function expression. */
function asExpression(f: B.Function): B.Expression {
	if (f.type !== 'ObjectMethod') return copyOf(f) as B.Expression;
	const { params, body, async, generator, returnType, loc } = copyOf(f);
	const made = { type: 'FunctionExpression', id: null, params, body, async, generator, returnType };
	return { ...made, loc } as unknown as B.Expression;
}

/** `Object.assign(to, ...given)`. */
function assignOf(n: B.Node | null | undefined): B.CallExpression | null {
	const e = n && plain(n);
	if (e?.type !== 'CallExpression' || !isMember(e.callee) || memberName(e.callee) !== 'assign')
		return null;
	return nameOf(e.callee.object) === 'Object' && e.arguments.length > 1 ? e : null;
}

const isConstant = (b: Binding | undefined): b is Binding => !!b && b.uses.every((u) => !u.write);

class MixedIn {
	private names: Bindings;

	constructor(
		private readonly project: Project,
		private readonly program: B.Program,
	) {
		this.names = new Bindings(program);
	}

	run(): void {
		this.ownNames();
		this.complete();
		this.names = new Bindings(this.program);
		for (const b of find(this.program, (n): n is B.BlockStatement => n.type === 'BlockStatement'))
			b.body = b.body.flatMap((s) => this.spread(s));
		this.names = new Bindings(this.program);
		this.holders();
		this.unused();
	}

	/** `Router.methods = { ... }` of a function at the top of a file: an object with its own name. */
	private ownNames(): void {
		const { body } = this.program;
		for (const [i, s] of body.entries()) {
			const a = assigned(s);
			if (!a || !isMember(a.to) || !isLiteral(a.right) || !hasMethods(a.right)) continue;
			const [owner, name] = [nameOf(a.to.object), memberName(a.to)];
			if (!owner || !name || name === 'prototype' || owner === 'module' || owner === 'exports')
				continue;
			const b = this.names.of(a.to.object as B.Identifier);
			if (!isConstant(b) || b.fn || !this.isFunction(b)) continue;
			// (Another name for the function could reach it too.)
			const uses = b.uses.filter((u) => isMember(u.parent) && memberName(u.parent) === name);
			const isWritten = uses.some(
				(u) =>
					u.parent !== a.to &&
					find(
						this.program,
						(n): n is B.AssignmentExpression =>
							n.type === 'AssignmentExpression' && n.left === u.parent,
					).length > 0,
			);
			if (isWritten) continue;
			const own = this.project.names.fresh(
				`${owner.charAt(0).toLowerCase()}${owner.slice(1)}${name.charAt(0).toUpperCase()}${name.slice(1)}`,
			);
			const places = new Set<B.Node>(uses.map((u) => u.parent));
			body[i] = variable('const', own, a.right);
			rewrite(this.program, (n) => (places.has(n) ? id(own) : undefined));
			this.names = new Bindings(this.program);
		}
	}

	private isFunction({ kind, node }: Binding): boolean {
		if (kind === 'function') return true;
		return node.type === 'VariableDeclarator' && !!node.init && isFunction(plain(node.init));
	}

	/** The literal that a constant of the file is. */
	private literalOf(e: B.Node | undefined): B.ObjectExpression | null {
		if (e?.type !== 'Identifier') return null;
		const b = this.names.of(e);
		if (!isConstant(b) || b.fn || b.node.type !== 'VariableDeclarator') return null;
		const o = b.node.init ? plain(b.node.init) : null;
		return isLiteral(o) && isWhole(o) ? o : null;
	}

	/** `methods.get = function () { ... };` at the top of the file, as part of the literal. */
	private complete(): void {
		const copied = new Set(
			find(this.program, (n): n is B.CallExpression => n.type === 'CallExpression').flatMap((c) =>
				(assignOf(c)?.arguments.slice(1) ?? []).map((a) => this.literalOf(a)),
			),
		);
		this.program.body = this.program.body.filter((s) => {
			const a = assigned(s);
			if (!a || !isMember(a.to) || !isFunction(a.right)) return true;
			const o = this.literalOf(a.to.object);
			const name = memberName(a.to);
			if (!o || !name || !copied.has(o) || o.properties.some((p) => keyName(p) === name))
				return true;
			const shape = { key: id(name), value: a.right, computed: false, shorthand: false };
			o.properties.push({ type: 'ObjectProperty', ...shape } as unknown as B.ObjectProperty);
			return false;
		});
	}

	/** A statement that copies methods, as one for each of them. */
	private spread(s: B.Statement): B.Statement[] {
		if (s.type === 'ExpressionStatement') return this.copies(s.expression) ?? [s];
		if (s.type === 'ReturnStatement') {
			const made = this.copies(s.argument);
			const to = assignOf(s.argument)?.arguments[0];
			return made ? [...made, { ...s, argument: to as B.Expression }] : [s];
		}
		// (`const api = Object.assign((x) => api.go(x), methods);`)
		if (s.type !== 'VariableDeclaration' || s.declarations.length !== 1) return [s];
		const [d] = s.declarations;
		const e = assignOf(d?.init);
		const [f] = e?.arguments ?? [];
		if (!d || !e || d.id.type !== 'Identifier' || !f || !isFunction(f)) return [s];
		const made = this.copies({ ...e, arguments: [d.id, ...e.arguments.slice(1)] }, true);
		if (!made) return [s];
		d.init = f as B.Expression;
		return [s, ...made];
	}

	private copies(e: B.Node | null | undefined, isMade = false): B.Statement[] | null {
		const c = assignOf(e);
		if (!c) return null;
		const [to, ...given] = c.arguments;
		if (to?.type !== 'Identifier') return null;
		const b = this.names.of(to);
		if (!isConstant(b) || !b.fn) return null;
		const isHolder = isMade || this.isFunction(b);
		if (!isHolder && !(b.node.type === 'VariableDeclarator' && isLiteral(b.node.init))) return null;
		const parts = given.map((g) => (isLiteral(g) && isWhole(g) ? g : this.literalOf(g)));
		if (!parts.every((p) => p !== null) || !parts.some(isHolder ? hasFunctions : hasMethods))
			return null;
		// (What is copied is written here, where its names have to mean the same.)
		const around = b.fn;
		const taken = new Set(
			find(around, (n): n is B.Node => isFunction(n) || n.type === 'VariableDeclarator').flatMap(
				(n) =>
					(isFunction(n) ? [...n.params, ...('id' in n ? [n.id] : [])] : [(n as Named).id]).flatMap(
						(p) => patternNames(p as B.Node).map((x) => x.name),
					),
			),
		);
		const out: B.Statement[] = [];
		for (const [i, part] of parts.entries()) {
			const from = given[i] as B.Node;
			const isOwn = from === part;
			for (const p of part.properties) {
				const name = keyName(p) as string;
				const f = functionOf(p);
				if (!isOwn && f && this.outer(f).some((n) => taken.has(n))) return null;
				const value = f
					? asExpression(f)
					: isOwn
						? ((p as B.ObjectProperty).value as B.Expression)
						: member(id(nameOf(from) as string), name);
				const made = run(store(member(id(to.name), name), value));
				out.push(Object.assign(made, { loc: p.loc }));
			}
		}
		return out;
	}

	/** The names that a function takes from around it. */
	private outer(f: B.Function): string[] {
		const inside = new Set(find(f, (_): _ is B.Node => true));
		return find(f, (n): n is B.Identifier => n.type === 'Identifier').flatMap((n) => {
			const b = this.names.of(n);
			return b && !inside.has(b.node) ? [n.name] : [];
		});
	}

	/** `f.use = function () { this.stack ... }` of a function: `this` is the function. */
	private holders(): void {
		const named = new Set<Binding>();
		for (const e of find(
			this.program,
			(n): n is B.AssignmentExpression => n.type === 'AssignmentExpression' && n.operator === '=',
		)) {
			const f = plain(e.right);
			if (!isMember(e.left) || f.type !== 'FunctionExpression') continue;
			const name = nameOf(e.left.object);
			const b = name === null ? undefined : this.names.of(e.left.object as B.Identifier);
			if (!name || !isConstant(b) || !b.fn || !this.isFunction(b)) continue;
			if (b.kind === 'function') named.add(b);
			const own = find(f, (n): n is B.Node => isFunction(n) || n.type === 'VariableDeclarator');
			if (own.some((n) => this.declares(n, name))) continue;
			rewrite(f.body, (n) => {
				if (bindsThis(n)) return false;
				return n.type === 'ThisExpression' ? Object.assign(id(name), { loc: n.loc }) : undefined;
			});
		}
		for (const b of named) this.asConstant(b.node as B.FunctionDeclaration);
	}

	private readonly declares = (n: B.Node, name: string): boolean =>
		(isFunction(n) ? n.params : [(n as Named).id as B.Node]).some((p) =>
			patternNames(p).some((x) => x.name === name),
		);

	/** `function router() {}` inside a function that gives it members: a constant that holds it. */
	private asConstant(f: B.FunctionDeclaration): void {
		for (const b of find(this.program, (n): n is B.BlockStatement => n.type === 'BlockStatement')) {
			if (!b.body.includes(f) || f.generator) continue;
			const { id: name, params, body, async, returnType, loc } = f;
			const made = { type: 'FunctionExpression', id: null, params, body, async, returnType, loc };
			b.body = [
				variable('const', (name as B.Identifier).name, made as unknown as B.Expression),
				...b.body.filter((s) => s !== f),
			];
		}
	}

	/** Takes away the objects of methods that nothing reads any more: they have no object. */
	private unused(): void {
		const names = new Bindings(this.program);
		this.program.body = this.program.body.filter((s) => {
			if (s.type !== 'VariableDeclaration' || s.declarations.length !== 1) return true;
			const [d] = s.declarations;
			if (!d || !isLiteral(d.init) || !hasMethods(d.init) || d.id.type !== 'Identifier')
				return true;
			return names.of(d.id)?.uses.length !== 0;
		});
	}
}

type Named = B.VariableDeclarator;

export function mixedIn(project: Project): void {
	for (const file of project.files) if (isMixed(file)) new MixedIn(project, file.program).run();
}

/** Whether a file of plain JavaScript gives functions or objects members with a `this`. */
const isMixed = ({ untyped, program }: HandFile): boolean =>
	!!untyped &&
	find(
		program,
		(n): n is B.Node =>
			!!assignOf(n) ||
			(n.type === 'AssignmentExpression' && isMember(n.left) && isFunction(plain(n.right))),
	).length > 0;
