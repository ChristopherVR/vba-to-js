// The names of members, parameters and locals. Where one is in scope, `jobs.sleep` is a member of its
// value and not of the module jobs, so a module that others name takes none of them.
import type * as B from '@babel/types';
import { declared, type HandFile } from './desugar/files';
import { find, isFunction } from './desugar/rewrite';

/** The names, in lower case. */
export function namesInside(files: readonly HandFile[]): Set<string> {
	const out = new Set<string>();
	const add = (n: B.Node): void => {
		for (const i of find(n, (x): x is B.Identifier => x.type === 'Identifier'))
			out.add(i.name.toLowerCase());
	};
	for (const { program } of files) {
		const top = new Set<B.Node>(program.body.map(declared));
		for (const n of find(program, (_): _ is B.Node => true)) {
			if (isFunction(n)) for (const p of n.params) add(p.type === 'AssignmentPattern' ? p.left : p);
			if (n.type === 'VariableDeclaration' && !top.has(n)) for (const v of n.declarations) add(v.id);
			if ((n.type === 'ClassProperty' || n.type === 'ClassMethod') && n.key.type === 'Identifier')
				add(n.key);
		}
	}
	return out;
}
