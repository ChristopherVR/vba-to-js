// `import * as shapes from './shapes'`, with `new shapes.Circle(2)`, `shapes.area(c)` and `shapes.count`: what
// is reached through the module that declares it is imported by its name instead, which every pass and
// writer knows. (A class of VBA is a module of its own, so `shapes.Circle` would name nothing.)
import type * as B from '@babel/types';
import type { NameAllocator } from '../names-alloc';
import { namesOf } from '../exports-file';
import type { HandFile } from './files';
import { namespaceUses, type NamespaceUse } from './namespace-uses';
import { fileOf } from './own-type-names';
import { id, member, rewrite } from './rewrite';

/** What a file exports: what it declares, and what it passes on of other files. */
function exportsOf(
	files: readonly HandFile[],
	file: HandFile,
	seen = new Set<HandFile>(),
): Set<string> {
	const out = new Set<string>();
	if (seen.has(file)) return out;
	seen.add(file);
	for (const s of file.program.body) {
		if (s.type === 'ExportAllDeclaration') {
			const from = fileOf(files, s.source.value);
			if (from) for (const name of exportsOf(files, from, seen)) out.add(name);
		}
		if (s.type !== 'ExportNamedDeclaration') continue;
		for (const x of s.specifiers) if (x.exported.type === 'Identifier') out.add(x.exported.name);
		if (s.declaration) for (const name of namesOf(s.declaration)) out.add(name);
	}
	// (No name of an import: `exports.ts` finds what it is.)
	out.delete('default');
	return out;
}

interface Space {
	readonly home: HandFile;
	readonly source: B.StringLiteral;
	readonly names: ReadonlySet<string>;
}

export function namespaceNames(files: readonly HandFile[], names: NameAllocator): void {
	for (const { program } of files) {
		apart(program, spacesOf(files, program));
		// `all.shapes.area`, with `export * as shapes from './shapes'`: one name after the other.
		let more = true;
		while (more) {
			const spaces = spacesOf(files, program);
			more = spaces.size > 0 && named(program, spaces, imported(files, program, spaces), names);
		}
	}
}

/** `const { area, tools: { round } } = shapes;` as `const area = shapes.area`, and so on. */
function apart(program: B.Program, spaces: ReadonlyMap<string, Space>): void {
	if (!spaces.size) return;
	rewrite(program, (n) => {
		if (n.type !== 'VariableDeclaration') return;
		n.declarations = n.declarations.flatMap((v) => {
			if (v.id.type !== 'ObjectPattern' || v.init?.type !== 'Identifier') return [v];
			const from = v.init.name;
			if (!spaces.has(from)) return [v];
			const parts = v.id.properties.map((p) =>
				p.type === 'ObjectProperty' && !p.computed && p.key.type === 'Identifier'
					? { key: p.key.name, value: p.value }
					: null,
			);
			if (!parts.every((p) => p && p.value.type !== 'AssignmentPattern')) return [v];
			return parts.map((p) => ({
				...v,
				id: p?.value as B.Identifier,
				init: member(id(from), p?.key as string),
			}));
		});
	});
}

/** The modules a file has as a whole, by the name it gives them. */
function spacesOf(files: readonly HandFile[], program: B.Program): Map<string, Space> {
	const out = new Map<string, Space>();
	for (const s of program.body) {
		const from = s.type === 'ImportDeclaration' && fileOf(files, s.source.value);
		if (!from) continue;
		const { source, specifiers } = s as B.ImportDeclaration;
		for (const x of specifiers) {
			const space =
				x.type === 'ImportNamespaceSpecifier'
					? { home: from, source }
					: x.type === 'ImportSpecifier' && x.imported.type === 'Identifier'
						? passedOn(files, from, x.imported.name)
						: null;
			if (space) out.set(x.local.name, { ...space, names: exportsOf(files, space.home) });
		}
	}
	return out;
}

/** The module that a file exports as a whole: `export * as shapes from './shapes'`. */
function passedOn(
	files: readonly HandFile[],
	{ program }: HandFile,
	name: string,
): Pick<Space, 'home' | 'source'> | null {
	for (const s of program.body) {
		if (s.type !== 'ExportNamedDeclaration') continue;
		const x = s.specifiers.find(
			(x) => x.exported.type === 'Identifier' && x.exported.name === name,
		);
		if (!x) continue;
		if (x.type === 'ExportNamespaceSpecifier') {
			const home = s.source && fileOf(files, s.source.value);
			return s.source && home ? { home, source: s.source } : null;
		}
		if (x.type !== 'ExportSpecifier' || s.source) return null;
		for (const i of program.body)
			if (i.type === 'ImportDeclaration')
				for (const y of i.specifiers) {
					const home = y.local.name === x.local.name && fileOf(files, i.source.value);
					if (home && y.type === 'ImportNamespaceSpecifier') return { home, source: i.source };
				}
	}
	return null;
}

/** What a file imports by name already, by the name it has through each namespace. */
function imported(
	files: readonly HandFile[],
	program: B.Program,
	spaces: ReadonlyMap<string, Space>,
): Map<string, string> {
	const out = new Map<string, string>();
	for (const s of program.body) {
		const home = s.type === 'ImportDeclaration' && fileOf(files, s.source.value);
		if (!home) continue;
		for (const x of (s as B.ImportDeclaration).specifiers)
			if (x.type === 'ImportSpecifier' && x.imported.type === 'Identifier')
				for (const [name, space] of spaces)
					if (space.home === home) out.set(`${name}.${x.imported.name}`, x.local.name);
	}
	return out;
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
	spaces: ReadonlyMap<string, Space>,
	locals: Map<string, string>,
	names: NameAllocator,
): boolean {
	const taken = takenIn(program);
	const imports: B.Statement[] = [];
	let replaced = false;
	const uses = new Map<B.Node, NamespaceUse>(
		namespaceUses(program, (n) => spaces.has(n)).map((use) => [use.node, use]),
	);
	rewrite(program, (n) => {
		const use = uses.get(n);
		const space = use && spaces.get(use.space.name);
		if (!use || !space?.names.has(use.name.name)) return undefined;
		const { name } = use;
		const key = `${use.space.name}.${name.name}`;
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
		replaced = true;
		return id(local);
	});
	program.body.unshift(...imports);
	return replaced;
}
