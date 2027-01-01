// `Box(1)` of a constructor function that begins with `if (!(this instanceof Box)) return new Box(n);`
// is `new Box(1)`: a class is never called.
import type * as B from '@babel/types';
import { find, rewrite } from './rewrite';

/** Classes that were such functions. */
export const callable = new WeakSet<B.ClassDeclaration>();

const isClass = (n: B.Node): n is B.ClassDeclaration => n.type === 'ClassDeclaration';

const isImport = (n: B.Node): n is B.ImportSpecifier | B.ImportDefaultSpecifier =>
	n.type === 'ImportSpecifier' || n.type === 'ImportDefaultSpecifier';

export function withNew(programs: readonly B.Program[]): void {
	const namesIn = (p: B.Program): string[] =>
		find(p, isClass).flatMap((c) => (callable.has(c) && c.id ? [c.id.name] : []));
	const all = new Set(programs.flatMap(namesIn));
	if (!all.size) return;
	for (const program of programs) {
		const names = new Set(namesIn(program));
		for (const { local } of find(program, isImport)) if (all.has(local.name)) names.add(local.name);
		if (!names.size) continue;
		rewrite(program, (n) => {
			if (n.type !== 'CallExpression' || n.callee.type !== 'Identifier') return undefined;
			return names.has(n.callee.name)
				? ({ ...n, type: 'NewExpression' } as unknown as B.NewExpression)
				: undefined;
		});
	}
}
