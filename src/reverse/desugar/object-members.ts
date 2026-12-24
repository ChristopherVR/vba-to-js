// The members of an object literal on their way to a class (object-classes.ts): what its type
// declares, functions as methods and methods as functions, and the names its methods use.
import type * as B from '@babel/types';
import { interfaceNamed } from './annotations';
import type { Project } from './files';
import { block, copyOf, find, giveBack, isFunction, keyName, rewrite } from './rewrite';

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

/** What a type declares, when it is an interface or an object type. */
function membersOf(project: Project, t: B.TSType | null): readonly B.TSTypeElement[] {
	if (t?.type === 'TSTypeLiteral') return t.members;
	if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return [];
	const { name } = t.typeName;
	return interfaceNamed(project, name)?.body.body ?? membersOf(project, project.aliasNamed(name));
}

/** The methods a type declares (`inc(): void`), when it declares any. */
export function methodNames(project: Project, t: B.TSType | null): Set<string> | null {
	const names = membersOf(project, t).flatMap((m) =>
		m.type === 'TSMethodSignature' ? [keyName(m) ?? ''] : [],
	);
	return names.length ? new Set(names) : null;
}

/** `inc: () => { ... }` as a method, unless it needs the `this` around the literal. */
export function asMethod(p: B.ObjectProperty): B.ObjectMethod | null {
	const f = p.value;
	if (f.type !== 'ArrowFunctionExpression' && f.type !== 'FunctionExpression') return null;
	if (f.type === 'ArrowFunctionExpression' && usesThis(f)) return null;
	return {
		type: 'ObjectMethod',
		kind: 'method',
		key: p.key,
		computed: false,
		params: f.params,
		body: f.body.type === 'BlockStatement' ? f.body : block([giveBack(f.body)]),
		async: f.async,
		generator: f.type === 'FunctionExpression' && !!f.generator,
		returnType: f.returnType ?? null,
		loc: p.loc,
	} as unknown as B.ObjectMethod;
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
