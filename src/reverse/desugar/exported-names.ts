// What a CommonJS file gives under a name that something else has in the file.
import type * as B from '@babel/types';
import { rename } from './class-wrappers';
import { id, rewrite } from './rewrite';
import { Bindings } from './steps/bindings';

/**
 * `function run() { ... }` beside `exports.run = function () { ... }`: callers know the exported one,
 * so that one has the name in VBA too.
 */
export function swapped(program: B.Program, name: string, local: string): void {
	const { top } = new Bindings(program);
	const [inner, given] = [top.get(name), top.get(local)];
	const listed = program.body
		.flatMap((s) => (s.type === 'ExportNamedDeclaration' ? s.specifiers : []))
		.filter((x): x is B.ExportSpecifier => x.type === 'ExportSpecifier');
	const isGiven = listed.some((x) => x.local.name === name);
	if (!inner || !given || isGiven || inner.kind === 'import') return;
	// `export { run2 as run }`: what the other files ask for stays.
	const names = listed.filter((x) => x.local.name === local);
	// (`{ run }` of an object keeps its key.)
	rewrite(program, (n) => {
		if (n.type === 'ObjectProperty' && n.shorthand) {
			n.shorthand = false;
			n.key = { ...n.key } as B.Identifier;
		}
		return undefined;
	});
	rename(inner, local);
	rename(given, name);
	for (const x of names) {
		x.local = id(name);
		x.exported = id(name);
	}
}
