// Types whose objects run code: one that declares methods, and one that a literal with an accessor is
// given (`const s: Shape = { get area() { ... } }`, desugar/accessor-objects.ts). Its objects are
// objects of a class; those of other types are Dictionaries.
import type * as B from '@babel/types';

type Body = (B.TSInterfaceBody | B.TSTypeLiteral) & { acts?: true };

const membersOf = (t: Body): readonly B.TSTypeElement[] =>
	t.type === 'TSInterfaceBody' ? t.body : t.members;

/** A function with members of its own: `interface Counter { (step: number): number; count: number }`. */
export const callSignature = (
	t: B.TSInterfaceBody | B.TSTypeLiteral,
): B.TSCallSignatureDeclaration | null =>
	membersOf(t).find((m) => m.type === 'TSCallSignatureDeclaration') ?? null;

export const isActing = (t: B.TSInterfaceBody | B.TSTypeLiteral): boolean =>
	!callSignature(t) &&
	(!!(t as Body).acts || membersOf(t).some((m) => m.type === 'TSMethodSignature'));

export const markActing = (t: B.TSInterfaceBody | B.TSTypeLiteral): void => {
	(t as Body).acts = true;
};
