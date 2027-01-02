// The other ways to say what an object is made from, as `Object.create` says it:
//
//   { __proto__: shape, r: 2 }               Object.assign(Object.create(shape), { r: 2 })
//   Object.setPrototypeOf({ r: 2 }, shape)   the same
//   Object.create(Stack.methods)             Object.create(StackMethods), a variable of its own
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { NameAllocator } from '../names-alloc';
import { isMember, memberName, nameOf } from './constructor-bodies';
import { call, find, id, isFunction, keyName, member, rewrite, variable } from './rewrite';
import { Bindings } from './steps/bindings';

const isCall = (n: B.Node | null | undefined): n is B.CallExpression =>
	n?.type === 'CallExpression';

/** The call of `Object.create`, `Object.assign` or another of them that an expression is. */
export function ofObject(n: B.Node | null | undefined, name: string): B.CallExpression | null {
	const e = n && plain(n);
	return isCall(e) &&
		isMember(e.callee) &&
		nameOf(e.callee.object) === 'Object' &&
		memberName(e.callee) === name
		? e
		: null;
}

/** `Shape` of `Object.create(Shape)`. */
export function createdOf(n: B.Node | null | undefined, isDescribed = false): string | null {
	const args = ofObject(n, 'create')?.arguments;
	return args?.length === (isDescribed ? 2 : 1) ? nameOf(args[0]) : null;
}

export type Member = B.ClassBody['body'][number];

/** An object that others are made from, or one that is made from another with members of its own. */
export interface Model {
	readonly base: string | null;
	readonly members: Member[];
	readonly at: B.Statement;
	readonly cls: string;
	readonly given: Set<B.Statement>;
	/** Whether other objects are made from it. */
	readonly isAsked: boolean;
	/** Whether another file declares it. */
	readonly isForeign?: boolean;
	/** The method that makes another object of the same kind. */
	maker?: string;
}

const made = (from: B.Expression, own: B.ObjectExpression): B.Expression => {
	const create = call(member(id('Object'), 'create'), [from]);
	return own.properties.length ? call(member(id('Object'), 'assign'), [create, own]) : create;
};

const isProto = (p: B.Node): p is B.ObjectProperty =>
	p.type === 'ObjectProperty' && !p.computed && !p.shorthand && keyName(p) === '__proto__';

export function prototypeForms(program: B.Program, names: NameAllocator): void {
	rewrite(program, (n) => {
		if (n.type === 'ObjectExpression') {
			const proto = n.properties.find(isProto);
			if (!proto) return undefined;
			n.properties = n.properties.filter((p) => p !== proto);
			const from = plain(proto.value) as B.Expression;
			return from.type === 'NullLiteral' ? undefined : made(from, n);
		}
		const [own, from] = ofObject(n, 'setPrototypeOf')?.arguments ?? [];
		const literal = own && plain(own);
		return literal?.type === 'ObjectExpression' && from
			? made(from as B.Expression, literal)
			: undefined;
	});
	linked(program);
	inlined(program, names);
	hoisted(program);
	lifted(program, names);
}

/**
 * `const shape = { area() { ... } }` in a function, which objects there are made from: a constant of
 * the file, where it uses nothing of the function.
 */
function hoisted(program: B.Program): void {
	const asked = new Set(
		find(program, isCall).flatMap((n) => nameOf(ofObject(n, 'create')?.arguments[0]) ?? []),
	);
	if (!asked.size) return;
	const all = [...new Bindings(program).all()];
	const top = new Set<string>(all.flatMap((b) => (b.fn ? [] : [nameOf(nodeName(b.node)) ?? ''])));
	for (const b of all) {
		const v = b.node;
		const name = v.type === 'VariableDeclarator' ? nameOf(v.id) : null;
		if (!b.fn || !name || !asked.has(name) || top.has(name)) continue;
		if (v.type !== 'VariableDeclarator' || v.init?.type !== 'ObjectExpression') continue;
		if (!v.init.properties.some(isMethod) || b.uses.some((u) => u.write)) continue;
		const inside = new Set(find(v.init, (n): n is B.Identifier => n.type === 'Identifier'));
		const isOpen = all.some(
			(o) =>
				o !== b &&
				o.fn &&
				o.uses.some((u) => inside.has(u.id)) &&
				!isWithin(v.init as B.Node, o.fn),
		);
		if (isOpen || all.filter((o) => nameOf(nodeName(o.node)) === name).length > 1) continue;
		const literal = v.init;
		let isTaken = false;
		rewrite(program, (n) => {
			if (n.type !== 'VariableDeclaration' || !n.declarations.includes(v)) return undefined;
			isTaken = true;
			n.declarations = n.declarations.filter((d) => d !== v);
			return n.declarations.length ? undefined : ({ type: 'EmptyStatement' } as B.Node);
		});
		if (!isTaken) continue;
		const at = program.body.findIndex((s) => s.type !== 'ImportDeclaration');
		program.body.splice(Math.max(at, 0), 0, variable('const', name, literal));
		top.add(name);
	}
}

const nodeName = (n: B.Node): B.Node | null => ('id' in n ? ((n.id as B.Node | null) ?? null) : n);

export const isMethod = (p: B.Node): boolean =>
	p.type === 'ObjectMethod' || (p.type === 'ObjectProperty' && isFunction(plain(p.value)));

/** Whether a function stands somewhere inside a node. */
const isWithin = (n: B.Node, f: B.Node): boolean => find(n, (x): x is B.Node => x === f).length > 0;

/** `const ann = Object.create({ full() { ... } }, ...);`, with a name for what it is made from. */
function inlined(program: B.Program, names: NameAllocator): void {
	program.body = program.body.flatMap((s) => {
		const [v, other] = s.type === 'VariableDeclaration' ? s.declarations : [];
		const filled = ofObject(v?.init, 'assign')?.arguments[0];
		const create = ofObject(filled ?? v?.init, 'create');
		const from = create?.arguments[0];
		if (other || !create || from?.type !== 'ObjectExpression' || !from.properties.some(isMethod))
			return [s];
		const own = names.fresh(`${nameOf(v?.id) ?? 'made'}Base`);
		create.arguments[0] = id(own);
		return [variable('const', own, from), s];
	});
}

/** `Object.setPrototypeOf(square, shape);` of an object that the file declares as a literal. */
function linked(program: B.Program): void {
	program.body = program.body.filter((s, at) => {
		const e = s.type === 'ExpressionStatement' ? ofObject(s.expression, 'setPrototypeOf') : null;
		const [own, from] = e?.arguments ?? [];
		const name = nameOf(own);
		if (!name || !nameOf(from)) return true;
		const isUse = (n: B.Node): n is B.Identifier =>
			n.type === 'Identifier' && (n.name === name || n.name === nameOf(from));
		for (let i = at - 1; i >= 0; i--) {
			const d = program.body[i] as B.Statement;
			const [v, other] = d.type === 'VariableDeclaration' ? d.declarations : [];
			if (v?.init && !other && nameOf(v.id) === name) {
				const literal = plain(v.init);
				if (literal.type !== 'ObjectExpression') return true;
				v.init = made(from as B.Expression, literal);
				return false;
			}
			// (What stands between may use it as it is without the members of the other.)
			if (find(d, isUse).length) return true;
		}
		return true;
	});
}

/** Gives `methods` of `const Stack = { methods: { ... } }` and `Stack.methods = { ... };` a name. */
function lifted(program: B.Program, names: NameAllocator): void {
	const asked = new Map<string, string>();
	const pathOf = (n: B.Node | null | undefined): string | null => {
		if (!isMember(n) || n.computed) return null;
		const [of, name] = [nameOf(n.object), memberName(n)];
		return of && name && name !== 'prototype' ? `${of}.${name}` : null;
	};
	for (const n of find(program, isCall)) {
		const path = pathOf(ofObject(n, 'create')?.arguments[0]);
		if (path) asked.set(path, '');
	}
	if (!asked.size) return;
	const own = (path: string, literal: B.Expression): B.Statement => {
		const [of = '', name = ''] = path.split('.');
		const made = names.fresh(of + name.charAt(0).toUpperCase() + name.slice(1));
		asked.set(path, made);
		return variable('const', made, literal);
	};
	program.body = program.body.flatMap((s) => {
		const before: B.Statement[] = [];
		for (const v of s.type === 'VariableDeclaration' ? s.declarations : [])
			for (const p of v.init?.type === 'ObjectExpression' ? v.init.properties : []) {
				const path = `${nameOf(v.id) ?? ''}.${keyName(p) ?? ''}`;
				if (p.type !== 'ObjectProperty' || asked.get(path) !== '') continue;
				if (p.value.type !== 'ObjectExpression') continue;
				before.push(own(path, p.value));
				p.value = id(asked.get(path) as string);
			}
		const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
		if (e?.type === 'AssignmentExpression' && e.operator === '=') {
			const path = pathOf(e.left) ?? '';
			if (asked.get(path) === '' && plain(e.right).type === 'ObjectExpression') {
				before.push(own(path, plain(e.right) as B.Expression));
				e.right = id(asked.get(path) as string);
			}
		}
		return [...before, s];
	});
	for (const n of find(program, isCall)) {
		const e = ofObject(n, 'create');
		const name = e && asked.get(pathOf(e.arguments[0]) ?? '');
		if (e && name) e.arguments[0] = id(name);
	}
}
