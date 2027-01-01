// A module that is handed over whole: `combine(reducers)`, `handlers[name](x)` where
// `import * as handlers from './handlers'`. A module of VBA is no value, so the file that does it
// makes an object of what the other one exports.
import type * as B from '@babel/types';
import { lastOf, namesOf } from '../exports-file';
import { moduleName, type HandFile, type Project } from './files';
import { namespaceUses } from './namespace-uses';
import { id, rewrite, variable } from './rewrite';
import { Bindings } from './steps/bindings';

const isType = (d: B.Node): boolean =>
	/^TS(?:Interface|TypeAlias)Declaration$/.test(d.type) ||
	(d as { declare?: boolean }).declare === true;

/** The values a file exports, as others name them. */
function exportsOf({ program, untyped }: HandFile): string[] {
	const out = new Set<string>();
	for (const s of program.body) {
		if (s.type !== 'ExportNamedDeclaration' || s.exportKind === 'type') continue;
		if (s.declaration && !isType(s.declaration)) for (const n of namesOf(s.declaration)) out.add(n);
	}
	// The names of a module are in the order of the alphabet, those of `exports` as they were given.
	return untyped ? [...out] : [...out].sort();
}

export function moduleObjects(project: Project): void {
	for (const file of project.files) {
		const spaces = new Map<string, HandFile>();
		for (const s of file.program.body)
			if (s.type === 'ImportDeclaration')
				for (const sp of s.specifiers) {
					const from = project.files.find(
						(f) => moduleName(f.fileName).toLowerCase() === lastOf(s.source.value),
					);
					if (sp.type === 'ImportNamespaceSpecifier' && from) spaces.set(sp.local.name, from);
				}
		if (!spaces.size) continue;
		const named = new Set<B.Node>(
			namespaceUses(file.program, (name) => spaces.has(name)).map((u) => u.space),
		);
		const bindings = new Bindings(file.program);
		const made = new Map<string, string>();
		rewrite(file.program, (n, parent, key) => {
			if (n.type === 'ImportDeclaration') return false;
			if (n.type !== 'Identifier' || !spaces.has(n.name) || named.has(n)) return undefined;
			if (bindings.of(n)?.kind !== 'import') return undefined;
			if (parent?.type === 'ObjectProperty' && key === 'value') parent.shorthand = false;
			const name = made.get(n.name) ?? project.names.fresh(`${n.name}Exports`);
			made.set(n.name, name);
			return Object.assign(id(name), { loc: n.loc });
		});
		// (Each name is imported under one of its own, as the file may use the name itself.)
		let last = file.program.body.map((s) => s.type).lastIndexOf('ImportDeclaration');
		for (const [space, name] of made) {
			const from = spaces.get(space) as HandFile;
			const taken = exportsOf(from).map((key) => ({ key, local: project.names.fresh(key) }));
			const properties = taken.map(({ key, local }) => ({
				...{ type: 'ObjectProperty', key: id(key), value: id(local) },
				...{ computed: false, shorthand: false },
			}));
			const all = { type: 'ObjectExpression', properties } as unknown as B.ObjectExpression;
			file.program.body.splice(++last, 0, variable('const', name, all));
			file.program.body.unshift({
				type: 'ImportDeclaration',
				source: { type: 'StringLiteral', value: `./${moduleName(from.fileName)}` },
				specifiers: taken.map(({ key, local }) => ({
					...{ type: 'ImportSpecifier', local: id(local), imported: id(key) },
				})),
			} as unknown as B.ImportDeclaration);
		}
	}
}
