// The type parameters of generic classes, interfaces and functions. VBA has no generics: inside
// the declaration `T` is what it extends, or any value (a Variant). The type `this` is the class.
import type * as B from '@babel/types';
import { ANY } from './annotations';
import type { Project } from './files';
import { copyOf, id, rewrite } from './rewrite';

export function typeParameters(project: Project): void {
	for (const { program } of project.files)
		rewrite(program, (n) => {
			// `put(v: T): this`: an object of the class.
			if (n.type === 'ClassDeclaration' && n.id) {
				const { name } = n.id;
				rewrite(n.body, (t) =>
					t.type === 'TSThisType'
						? ({ type: 'TSTypeReference', typeName: id(name) } as B.TSTypeReference)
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
			(n as { typeParameters?: B.Node | null }).typeParameters = null;
			rewrite(n, (t) => {
				if (t.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return;
				const to = t.typeParameters ? undefined : types.get(t.typeName.name);
				return to && copyOf(to);
			});
		});
}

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
