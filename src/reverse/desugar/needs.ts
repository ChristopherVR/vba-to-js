// Code that a pass moves from one file to another takes what it uses along: the other file imports
// the functions and variables of the first, and what the first imports.
import type * as B from '@babel/types';
import { declared, type HandFile, type Project } from './files';
import { copyOf, find } from './rewrite';

export function needs(
	project: Project,
	from: HandFile,
	to: HandFile,
	members: readonly B.Node[],
): void {
	if (from === to) return;
	const used = new Set(
		members
			.flatMap((m) => find(m, (n): n is B.Identifier => n.type === 'Identifier'))
			.map((n) => n.name),
	);
	const own = from.program.body.flatMap((s) => {
		const d = declared(s);
		if (d.type === 'FunctionDeclaration' && d.id) return [d.id.name];
		if (d.type !== 'VariableDeclaration') return [];
		return d.declarations.flatMap((v) => (v.id.type === 'Identifier' ? [v.id.name] : []));
	});
	const names = own.filter((name) => used.has(name));
	if (names.length) project.share(from, to, names);
	for (const s of from.program.body) {
		if (s.type !== 'ImportDeclaration') continue;
		const known = new Set(
			to.program.body.flatMap((x) =>
				x.type === 'ImportDeclaration' ? x.specifiers.map((y) => y.local.name) : [],
			),
		);
		const specifiers = s.specifiers.filter(
			(x) => used.has(x.local.name) && !known.has(x.local.name),
		);
		if (specifiers.length) to.program.body.unshift({ ...copyOf(s), specifiers });
	}
}
