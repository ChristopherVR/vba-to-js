// The object of a generator reaches the members of the object whose method made it, which VBA allows
// for public ones alone.
import type * as B from '@babel/types';
import { find, keyName } from '../rewrite';

/** The names a piece of code asks any object for. */
export const membersUsed = (body: B.Node): Set<string> =>
	new Set(
		find(body, (n): n is B.MemberExpression => n.type === 'MemberExpression').flatMap((n) =>
			!n.computed && n.property.type === 'Identifier' ? [n.property.name] : [],
		),
	);

/** Makes the members of those names public in every class. */
export function showMembers(
	classes: readonly { readonly node: B.ClassDeclaration }[],
	used: ReadonlySet<string>,
): void {
	for (const { node } of classes)
		for (const m of node.body.body) {
			if (used.has(keyName(m) ?? '')) show(m);
			if (m.type !== 'ClassMethod' || m.kind !== 'constructor') continue;
			for (const p of m.params) {
				if (p.type !== 'TSParameterProperty') continue;
				const own = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
				if (own.type === 'Identifier' && used.has(own.name)) show(p);
			}
		}
}

const show = (m: B.Node): void => {
	const it = m as { accessibility?: string | null };
	if (it.accessibility === 'private' || it.accessibility === 'protected')
		it.accessibility = 'public';
};
