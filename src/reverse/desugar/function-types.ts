// The function type that a type of the program stands for: `Step` of `type Step = (log: Log) => void`,
// of an interface with a call signature, and of `Step | undefined`.
import type * as B from '@babel/types';
import type { Project } from './files';
import { membersOf } from './object-members';
import { substituted } from './type-parameters';

/** The name of a type that is one: `Step`, or `Map` of `Map<string, Step>`. */
export const typeName = (t: B.Node | null | undefined): string | null =>
	t?.type === 'TSTypeReference' && t.typeName.type === 'Identifier' ? t.typeName.name : null;

export function functionType(
	project: Project,
	t: B.TSType | null | undefined,
	depth = 0,
): B.TSFunctionType | null {
	if (!t || depth > 9) return null;
	if (t.type === 'TSFunctionType') return t;
	if (t.type === 'TSParenthesizedType') return functionType(project, t.typeAnnotation, depth + 1);
	if (t.type === 'TSUnionType') {
		const all = t.types.flatMap((x) => functionType(project, x, depth + 1) ?? []);
		return all.length === 1 ? (all[0] as B.TSFunctionType) : null;
	}
	const name = typeName(t);
	if (name === null) return null;
	const call = membersOf(project, t).find((m) => m.type === 'TSCallSignatureDeclaration');
	if (call) return { ...call, type: 'TSFunctionType' } as unknown as B.TSFunctionType;
	const own = project.aliasOf(name);
	if (!own) return null;
	const given = (t as B.TSTypeReference).typeParameters?.params ?? [];
	const names = (own.typeParameters?.params ?? []).map((p) =>
		typeof p.name === 'string' ? p.name : (p.name as B.Identifier).name,
	);
	const to = (n: B.Node): B.TSType | undefined => given[names.indexOf(typeName(n) ?? '')];
	return functionType(project, substituted(own.typeAnnotation, to), depth + 1);
}
