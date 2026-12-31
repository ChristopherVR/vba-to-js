// `function f({ size = 1 }: Options = {})`: a parameter with a default that is taken apart is one with
// a name (`options: Options = {}`), taken apart by the first statement of the body. Its default is then
// one like any other, which VBA has as an Optional parameter.
import type * as B from '@babel/types';
import { mentions } from '../walk';
import { block, find, giveBack, isFunction } from './rewrite';
import type { Project } from './files';

type Pattern = B.ObjectPattern | B.ArrayPattern;

const isPattern = (n: B.Node): n is Pattern =>
	n.type === 'ObjectPattern' || n.type === 'ArrayPattern';

/** The names in a pattern (those of its keys and defaults too: more than enough). */
const namesIn = (p: Pattern): Set<string> =>
	new Set(find(p, (n): n is B.Identifier => n.type === 'Identifier').map((n) => n.name));

export function defaultPatterns({ files, names }: Project): void {
	for (const { program } of files)
		for (const f of find(program, isFunction)) {
			const taken: B.Statement[] = [];
			f.params.forEach((p, i) => {
				if (p.type !== 'AssignmentPattern' || !isPattern(p.left)) return;
				const pattern = p.left;
				// A later default that reads a part needs it before the body.
				const parts = namesIn(pattern);
				if (f.params.slice(i + 1).some((q) => q.type === 'AssignmentPattern' && mentions(q, parts)))
					return;
				const { typeAnnotation, loc } = pattern;
				const name = names.fresh('options');
				p.left = { type: 'Identifier', name, typeAnnotation, loc } as B.Identifier;
				delete pattern.typeAnnotation;
				taken.push({
					type: 'VariableDeclaration',
					kind: 'let',
					declarations: [
						{ type: 'VariableDeclarator', id: pattern, init: { type: 'Identifier', name, loc }, loc },
					],
					loc,
				} as unknown as B.VariableDeclaration);
			});
			if (!taken.length) continue;
			if (f.body.type !== 'BlockStatement')
				f.body = Object.assign(block([giveBack(f.body)]), { loc: f.body.loc });
			f.body.body.unshift(...taken);
		}
}
