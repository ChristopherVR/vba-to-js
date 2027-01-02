// The members of an object literal on their way to a class (object-classes.ts): what its type
// declares, functions as methods and methods as functions, and the names its methods use.
import type * as B from '@babel/types';
import { isActing } from '../acting-types';
import { interfaceNamed } from './annotations';
import type { Project } from './files';
import {
	block,
	copyOf,
	find,
	giveBack,
	isFunction,
	keyName,
	rewrite,
	member,
	run,
	self,
	type Made,
} from './rewrite';

export const usesThis = (m: B.Node): boolean =>
	find(m, (n): n is B.ThisExpression => n.type === 'ThisExpression').length > 0;

/** The uses of a module's name in the methods. */
export const named = (methods: readonly B.ObjectMethod[], name: string): Set<B.Identifier> => {
	const out = new Set<B.Identifier>();
	for (const m of methods) {
		const local = find(m, (n): n is B.VariableDeclarator => n.type === 'VariableDeclarator');
		const params = [m, ...find(m, isFunction)].flatMap((f) => f.params as B.Node[]);
		const taken = [...local.map((v) => v.id), ...params].some(
			(p) => find(p, (n): n is B.Identifier => n.type === 'Identifier' && n.name === name).length,
		);
		if (taken) continue;
		rewrite(m, (n, at, key) => {
			if (n.type !== 'Identifier' || n.name !== name) return;
			if ((key === 'property' || key === 'key') && !(at as { computed?: boolean }).computed) return;
			out.add(n);
		});
	}
	return out;
};

/** Puts something else where a name is used; `this` of a function inside is not the object's. */
export function replace(
	methods: readonly B.ObjectMethod[],
	uses: ReadonlySet<B.Node>,
	by: () => B.Expression,
): void {
	for (const m of methods)
		rewrite(m, (n) => {
			if (n.type === 'ObjectProperty' && n.shorthand && uses.has(n.value)) n.shorthand = false;
			return uses.has(n) ? by() : undefined;
		});
}

/** The interface or the object type that a type is. */
export function bodyOf(
	project: Project,
	t: B.TSType | null,
): B.TSInterfaceBody | B.TSTypeLiteral | null {
	if (t?.type === 'TSTypeLiteral') return t;
	if (t?.type === 'TSParenthesizedType') return bodyOf(project, t.typeAnnotation);
	if (t?.type === 'TSIntersectionType') {
		const all = t.types.map((x) => bodyOf(project, x));
		if (all.some((b) => !b)) return null;
		const members = all.flatMap((b) =>
			b?.type === 'TSInterfaceBody' ? b.body : (b?.members ?? []),
		);
		return { type: 'TSTypeLiteral', members } as B.TSTypeLiteral;
	}
	if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return null;
	const { name } = t.typeName;
	return interfaceNamed(project, name)?.body ?? bodyOf(project, project.aliasNamed(name));
}

/** What a type declares, when it is an interface or an object type. */
export function membersOf(project: Project, t: B.TSType | null): readonly B.TSTypeElement[] {
	const body = bodyOf(project, t);
	return body?.type === 'TSInterfaceBody' ? body.body : (body?.members ?? []);
}

/** The methods a type declares (`inc(): void`), when its objects are those of a class. */
export function methodNames(project: Project, t: B.TSType | null): Set<string> | null {
	const body = bodyOf(project, t);
	if (!body || !isActing(body)) return null;
	return new Set(
		membersOf(project, t).flatMap((m) =>
			m.type === 'TSMethodSignature' ? [keyName(m) ?? ''] : [],
		),
	);
}

/** `(s) => console.log(s)` gives nothing back. */
const isPrinting = (e: B.Expression): boolean =>
	e.type === 'CallExpression' &&
	e.callee.type === 'MemberExpression' &&
	e.callee.object.type === 'Identifier' &&
	e.callee.object.name === 'console';

/** `inc: () => { ... }` as a method. */
export const methodOf = (p: B.ObjectProperty): B.ObjectMethod => {
	const f = p.value as B.ArrowFunctionExpression | B.FunctionExpression;
	return {
		type: 'ObjectMethod',
		kind: 'method',
		key: p.key,
		computed: false,
		params: f.params,
		body:
			f.body.type === 'BlockStatement'
				? f.body
				: block([isPrinting(f.body) ? run(f.body) : giveBack(f.body)]),
		async: f.async,
		generator: f.type === 'FunctionExpression' && !!f.generator,
		returnType: f.returnType ?? null,
		loc: p.loc,
	} as unknown as B.ObjectMethod;
};

/** A function that the program replaces by another: it stays in a field. */
export type Replaced = B.Node & { isReplaced?: true };

/** The same, unless it needs the `this` around the literal. */
export function asMethod(p: B.ObjectProperty): B.ObjectMethod | null {
	const f = p.value;
	if ((f as Replaced).isReplaced) return null;
	if (f.type !== 'ArrowFunctionExpression' && f.type !== 'FunctionExpression') return null;
	if (f.type === 'ArrowFunctionExpression' && usesThis(f)) return null;
	return methodOf(p);
}

/** The class whose `this` the arrows of a literal mean, if a class of the literal can hold it. */
export function ownerOf(
	arrows: readonly B.Node[],
	around: readonly B.Node[],
): B.ClassDeclaration | null {
	const outwards = [...around].reverse();
	const at = outwards.findIndex(
		(n) =>
			n.type === 'ClassMethod' ||
			n.type === 'ClassProperty' ||
			(isFunction(n) && n.type !== 'ArrowFunctionExpression'),
	);
	const m = outwards[at];
	const c = outwards.slice(at + 1).find((n) => n.type === 'ClassDeclaration');
	if ((m?.type !== 'ClassMethod' && m?.type !== 'ClassProperty') || m.static || !c) return null;
	const isBound = (n: B.Node): boolean =>
		n.type === 'Super' ||
		n.type === 'PrivateName' ||
		(isFunction(n) && n.type !== 'ArrowFunctionExpression' && usesThis(n));
	return arrows.some((a) => find(a, (n): n is B.Node => isBound(n)).length)
		? null
		: (c as B.ClassDeclaration);
}

/** Puts something else for the `this` of arrows, whose class lets others use what they use. */
export function handOver(arrows: readonly B.Node[], c: B.ClassDeclaration, key: string): void {
	const used = new Set<string>();
	const made = new Set<B.Node>();
	for (const a of arrows)
		rewrite(a, (n, parent, at) => {
			if (n.type !== 'ThisExpression' || made.has(n)) return undefined;
			if (at === 'object' && parent?.type === 'MemberExpression')
				used.add(keyName({ key: parent.property } as B.Node) ?? '');
			const own = self();
			made.add(own);
			return member(own, key);
		});
	for (const m of c.body.body) {
		if (m.type === 'ClassProperty' || m.type === 'ClassMethod')
			if (used.has(keyName(m) ?? '') && m.accessibility) m.accessibility = 'public';
		if (m.type !== 'ClassMethod' || m.kind !== 'constructor') continue;
		for (const p of m.params) {
			if (p.type !== 'TSParameterProperty') continue;
			const own = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
			if (own.type === 'Identifier' && used.has(own.name)) p.accessibility = 'public';
		}
	}
}

/** `inc() { ... }` as the property `inc: () => { ... }`. */
export const held = (m: B.ObjectMethod): B.ObjectProperty =>
	({
		type: 'ObjectProperty',
		key: m.key,
		computed: false,
		shorthand: false,
		loc: m.loc,
		value: {
			type: 'ArrowFunctionExpression',
			params: m.params,
			body: m.body,
			async: m.async,
			returnType: m.returnType,
			loc: m.loc,
			told: (m as Made).told,
		},
	}) as unknown as B.ObjectProperty;

/** Gives the methods the types their object's type declares; VBA asks for an interface's own. */
export function signatures(
	project: Project,
	t: B.TSType | null,
	methods: readonly B.ObjectMethod[],
): void {
	for (const s of membersOf(project, t)) {
		if (s.type !== 'TSMethodSignature') continue;
		const m = methods.find((x) => x.kind === 'method' && keyName(x) === keyName(s));
		if (!m) continue;
		m.returnType ??= copyOf(s.typeAnnotation) ?? null;
		m.params.forEach((p, i) => {
			const from = s.parameters[i];
			const to = p.type === 'AssignmentPattern' ? p.left : p;
			if (to.type === 'Identifier' && from?.type === 'Identifier')
				to.typeAnnotation ??= copyOf(from.typeAnnotation) ?? null;
		});
		// VBA wants every parameter the interface has, also one the method leaves out.
		for (const p of s.parameters.slice(m.params.length))
			if (p.type === 'Identifier') m.params.push(copyOf(p));
	}
}

/** What methods read and store on `this`: a field that only `this.seen = ...` makes is one too. */
export function ownNames(methods: readonly B.ObjectMethod[]): Set<string> {
	const names = new Set<string>();
	for (const m of methods)
		rewrite(m.body, (n) => {
			if (isFunction(n) && n.type !== 'ArrowFunctionExpression') return false;
			if (n.type !== 'MemberExpression' && n.type !== 'OptionalMemberExpression') return undefined;
			const { object, property, computed } = n;
			if (object.type !== 'ThisExpression' || computed || property.type !== 'Identifier')
				return undefined;
			if (!/^(?:constructor|hasOwnProperty|toString|valueOf)$/.test(property.name))
				names.add(property.name);
			return undefined;
		});
	return names;
}
