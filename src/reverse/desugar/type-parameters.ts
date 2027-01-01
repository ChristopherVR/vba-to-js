// The type parameters of generic classes, interfaces and functions. VBA has no generics: inside
// the declaration `T` is what it extends, or any value (a Variant). The type `this` is the class.
import type * as B from '@babel/types';
import { ANY } from './annotations';
import type { Generic } from '../shapes';
import type { ObjectLiteralType } from '../types';
import type { Project } from './files';
import { copyOf, find, id, rewrite } from './rewrite';

export function typeParameters(project: Project): void {
	defaults(project);
	for (const { program } of project.files) erase(program, true);
}

const named = (t: B.Node): string | null =>
	t.type === 'TSTypeReference' && t.typeName.type === 'Identifier' ? t.typeName.name : null;

/** A copy of a type with others in place of some of its parts, which are not looked into again. */
export function substituted(t: B.TSType, to: (n: B.Node) => B.TSType | undefined): B.TSType {
	const root = { type: 'File', node: copyOf(t) } as unknown as B.Node & { node: B.TSType };
	const made = new Set<B.Node>();
	rewrite(root, (n) => {
		if (made.has(n)) return false;
		const next = to(n);
		if (!next) return undefined;
		const own = copyOf(next);
		for (const x of find(own, (_): _ is B.Node => true)) made.add(x);
		return own;
	});
	return root.node;
}

/** `Result<number>` of `type Result<T, E = string>` is `Result<number, string>`. */
function defaults(project: Project): void {
	const all = new Map<string, readonly B.TSTypeParameter[]>();
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (!/^(?:ClassDeclaration|TSInterfaceDeclaration|TSTypeAliasDeclaration)$/.test(n.type))
				return;
			const { id: name, typeParameters: own } = n as B.TSInterfaceDeclaration;
			if (name && own?.params.some((p) => p.default)) all.set(name.name, own.params);
		});
	if (!all.size) return;
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (n.type !== 'TSTypeReference' || n.typeName.type !== 'Identifier') return;
			const wanted = all.get(n.typeName.name);
			const given = [...(n.typeParameters?.params ?? [])];
			if (!wanted || given.length >= wanted.length) return;
			for (const p of wanted.slice(given.length)) {
				if (!p.default) return;
				const names = declared({ type: 'TSTypeParameterDeclaration', params: [...wanted] });
				given.push(substituted(p.default, (r) => given[names.indexOf(named(r) ?? '')]));
			}
			n.typeParameters = { type: 'TSTypeParameterInstantiation', params: given } as never;
		});
}

/** Replaces the type parameters inside `root`, where `keep` remembering what members of classes said. */
function erase(root: B.Node, keep: boolean): void {
	rewrite(root, (n) => {
		// `keyof T`: the name of a member.
		if (n.type === 'TSTypeOperator' && n.operator === 'keyof') return copyOf(ANY);
		// `put(v: T): this`: an object of the class.
		if (n.type === 'ClassDeclaration' && n.id) {
			const { name } = n.id;
			const params = declared(n.typeParameters).map((p) => reference(p));
			const typeParameters = { type: 'TSTypeParameterInstantiation', params };
			rewrite(n.body, (t) =>
				t.type === 'TSThisType'
					? ({
							...reference(name),
							...(params.length && { typeParameters: copyOf(typeParameters) }),
						} as B.TSTypeReference)
					: undefined,
			);
		}
		const own = (n as { typeParameters?: B.Node | null }).typeParameters;
		if (own?.type !== 'TSTypeParameterDeclaration') return;
		const types = new Map<string, B.TSType>();
		for (const p of own.params) {
			const name = typeof p.name === 'string' ? p.name : (p.name as B.Identifier).name;
			types.set(name, p.constraint && !mentions(p.constraint, own) ? p.constraint : ANY);
		}
		const generic =
			n.type === 'TSInterfaceDeclaration' || n.type === 'TSTypeAliasDeclaration'
				? copyOf(asType(n))
				: null;
		const said = keep ? membersOf(n) : [];
		(n as { typeParameters?: B.Node | null }).typeParameters = null;
		rewrite(n, (t) => {
			if (t.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return;
			const to = t.typeParameters ? undefined : types.get(t.typeName.name);
			return to && copyOf(to);
		});
		if (generic) (n as Generics).generic = { names: [...types.keys()], type: generic };
		for (const [m, node] of said) (m as Said).said = { names: [...types.keys()], node };
	});
}

const reference = (name: string): B.TSTypeReference =>
	({ type: 'TSTypeReference', typeName: id(name) }) as B.TSTypeReference;

/** The names a declaration gives its type parameters. */
const declared = (own: B.Node | null | undefined): string[] =>
	own?.type === 'TSTypeParameterDeclaration'
		? own.params.map((p) => (typeof p.name === 'string' ? p.name : (p.name as B.Identifier).name))
		: [];

/** The members of a generic class or interface as they are written, without their bodies. */
function membersOf(n: B.Node): [B.Node, B.Node][] {
	if (n.type !== 'ClassDeclaration' && n.type !== 'TSInterfaceDeclaration') return [];
	return n.body.body.map((m) => {
		const bare = { ...m } as { body?: unknown; value?: unknown };
		if (bare.body) bare.body = { type: 'BlockStatement', body: [], directives: [] };
		delete bare.value;
		const node = copyOf(bare) as unknown as B.Node;
		// The type parameters of the method itself.
		erase({ type: 'File', node } as unknown as B.Node, false);
		return [m, node];
	});
}

/** A member of a generic class keeps what it said of the type parameters. */
export type Said = { said?: { readonly names: readonly string[]; readonly node: B.Node } };

/** A declaration that had type parameters keeps what it was, for `Box<number>`. */
export type Generics = { generic?: Generic };

/** The type an interface or an alias declares. */
export const asType = (d: B.TSInterfaceDeclaration | B.TSTypeAliasDeclaration): B.TSType =>
	d.type === 'TSTypeAliasDeclaration'
		? d.typeAnnotation
		: ({
				type: 'TSTypeLiteral',
				members: d.body.body,
				extends: (d.extends ?? []).flatMap((e) =>
					e.expression.type === 'Identifier'
						? [{ ...e, type: 'TSTypeReference', typeName: e.expression }]
						: [],
				),
			} as unknown as ObjectLiteralType);

/** Whether a constraint names one of the parameters declared with it. */
function mentions(t: B.TSType, own: B.TSTypeParameterDeclaration): boolean {
	const names = new Set(
		own.params.map((p) => (typeof p.name === 'string' ? p.name : (p.name as B.Identifier).name)),
	);
	let found = false;
	rewrite({ type: 'File', t } as unknown as B.Node, (n) => {
		if (n.type === 'Identifier' && names.has(n.name)) found = true;
	});
	return found;
}
