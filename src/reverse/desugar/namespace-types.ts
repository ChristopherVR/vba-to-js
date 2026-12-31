// `new shapes.Circle(2)` with `import * as shapes from './shapes'`: a class of VBA is a module of its
// own, so what is reached through the module that declares it is imported by its name instead. The
// same goes for the interfaces and enums of a file; its functions and constants stay `shapes.area`.
import type * as B from '@babel/types';
import type { NameAllocator } from '../names-alloc';
import { declared, type HandFile } from './files';
import { fileOf } from './own-type-names';
import { id, rewrite } from './rewrite';

const TYPES =
	/^(?:ClassDeclaration|TSInterfaceDeclaration|TSEnumDeclaration|TSTypeAliasDeclaration)$/;

/** The types a file exports where it declares them. */
function typesOf(file: HandFile): Set<string> {
	const out = new Set<string>();
	for (const s of file.program.body) {
		const d = declared(s);
		if (s.type === 'ExportNamedDeclaration' && TYPES.test(d.type))
			out.add((d as B.TSEnumDeclaration).id.name);
	}
	return out;
}

export function namespaceTypes(files: readonly HandFile[], names: NameAllocator): void {
	for (const { program } of files) {
		const spaces = new Map<string, { source: B.StringLiteral; types: Set<string> }>();
		for (const s of program.body) {
			if (s.type !== 'ImportDeclaration') continue;
			const from = fileOf(files, s.source.value);
			for (const x of from ? s.specifiers : [])
				if (x.type === 'ImportNamespaceSpecifier')
					spaces.set(x.local.name, { source: s.source, types: typesOf(from as HandFile) });
		}
		if (spaces.size) named(program, spaces, names);
	}
}

/** The names a file uses on their own, not after a dot, in lower case as VBA does not tell them apart. */
function takenIn(program: B.Program): Set<string> {
	const out = new Set<string>();
	rewrite(program, (n, parent, key) => {
		if (n.type !== 'Identifier') return;
		const isMember = /^(?:property|key)$/.test(key) && !(parent as B.MemberExpression).computed;
		if (!isMember && !(key === 'right' && parent?.type === 'TSQualifiedName'))
			out.add(n.name.toLowerCase());
	});
	return out;
}

function named(
	program: B.Program,
	spaces: ReadonlyMap<string, { source: B.StringLiteral; types: Set<string> }>,
	names: NameAllocator,
): void {
	const taken = takenIn(program);
	const locals = new Map<string, string>();
	const imports: B.Statement[] = [];
	rewrite(program, (n) => {
		const [of, name] =
			n.type === 'MemberExpression' && !n.computed
				? [n.object, n.property]
				: n.type === 'TSQualifiedName'
					? [n.left, n.right]
					: [];
		if (of?.type !== 'Identifier' || name?.type !== 'Identifier') return undefined;
		const space = spaces.get(of.name);
		if (!space?.types.has(name.name)) return undefined;
		const key = `${of.name}.${name.name}`;
		let local = locals.get(key);
		if (!local) {
			local = taken.has(name.name.toLowerCase()) ? names.fresh(name.name) : name.name;
			taken.add(local.toLowerCase());
			locals.set(key, local);
			imports.push({
				type: 'ImportDeclaration',
				specifiers: [{ type: 'ImportSpecifier', imported: id(name.name), local: id(local) }],
				source: { ...space.source },
			} as unknown as B.ImportDeclaration);
		}
		return id(local);
	});
	program.body.unshift(...imports);
}
