// VBA has no generic code: a type parameter stands for any value, or for the type it extends when
// that is one VBA has a word for.
import type * as B from '@babel/types';
import type { Project } from './files';
import { isNode, rewrite } from './rewrite';

const PLAIN = /^TS(?:String|Number|Boolean|Object)Keyword$/;

export function typeParameters(project: Project): void {
	for (const { program } of project.files) replace(program, new Map());
}

function replace(root: B.Node, outer: ReadonlyMap<string, B.TSType>): void {
	rewrite(root, (n) => {
		if (n.type === 'TSTypeReference' && n.typeName.type === 'Identifier') {
			const type = outer.get(n.typeName.name);
			return type && { ...type };
		}
		const own = (n as { typeParameters?: unknown }).typeParameters;
		if (!isNode(own) || own.type !== 'TSTypeParameterDeclaration') return;
		const inner = new Map(outer);
		for (const p of (own as unknown as B.TSTypeParameterDeclaration).params) {
			const name = typeof p.name === 'string' ? p.name : (p.name as unknown as B.Identifier).name;
			const type = p.constraint;
			inner.set(
				name,
				type && PLAIN.test(type.type) ? type : ({ type: 'TSAnyKeyword' } as B.TSType),
			);
		}
		delete (n as { typeParameters?: unknown }).typeParameters;
		replace(n, inner);
		return false;
	});
}
