// The library types a VBA project can have a class of its own for: in a hand-written file `RegExp`
// is TypeScript's, so the pass gives these names a spelling that no class can have (`types.ts`).
// It also drops the `!` of `o.list![0]`, which says something of a type only.
import type * as B from '@babel/types';
import type { Project } from './files';
import { rewrite } from './rewrite';

const LIBRARY: Readonly<Record<string, string>> = {
	RegExp: ' RegExp',
	RegExpMatchArray: ' RegExpMatch',
	RegExpExecArray: ' RegExpMatch',
};

export function libraryTypes(project: Project): void {
	const own = new Set(project.classes().map((c) => c.name));
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (n.type === 'TSNonNullExpression') {
				let inner: B.Expression = n.expression;
				while (inner.type === 'TSNonNullExpression') inner = inner.expression;
				return inner;
			}
			if (n.type === 'TSBigIntKeyword') return reference(' bigint');
			if (n.type === 'TSTypeReference' && n.typeName.type === 'Identifier') {
				const name = own.has(n.typeName.name) ? undefined : LIBRARY[n.typeName.name];
				return name === undefined ? undefined : reference(name);
			}
		});
}

const reference = (name: string): B.TSTypeReference =>
	({ type: 'TSTypeReference', typeName: { type: 'Identifier', name } }) as B.TSTypeReference;
