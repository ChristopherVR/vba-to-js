// One hand-written file as others see it: what it exports, and where each name comes from.
import type * as B from '@babel/types';
import { moduleName, type HandFile } from './desugar/files';

/** Where an exported name comes from: a declaration of a file, or all of a file (`null`). */
export interface Origin {
	readonly file: FileExports;
	readonly name: string | null;
}

export const word = (n: B.Identifier | B.StringLiteral): string =>
	n.type === 'Identifier' ? n.name : n.value;

export const identifier = (name: string): B.Identifier =>
	({ type: 'Identifier', name }) as B.Identifier;

/** The file a path names, in lower case and without its extension. */
export const lastOf = (path: string): string =>
	path
		.replace(/\.(?:[cm]?[jt]s|[jt]sx)$/, '')
		.replace(/^.*\//, '')
		.toLowerCase();

/** Imports as `./money`, whichever of `./money.js`, `./money.ts` and `./money` the files write. */
export function plainSources(files: readonly HandFile[]): void {
	for (const { program } of files)
		for (const s of program.body)
			if ('source' in s && s.source && /^\.{1,2}\//.test(s.source.value))
				s.source.value = s.source.value.replace(/\.(?:[cm]?[jt]s|[jt]sx)$/, '');
}

/** The names a top-level declaration declares. */
export function namesOf(d: B.Statement): string[] {
	if (d.type === 'VariableDeclaration')
		return d.declarations.flatMap((v) => (v.id.type === 'Identifier' ? [v.id.name] : []));
	const id = 'id' in d ? d.id : null;
	return id && typeof id === 'object' && 'type' in id && id.type === 'Identifier' ? [id.name] : [];
}

/** The exports and imports of one file. */
export class FileExports {
	/** The declarations and imports the file exports, by the name others import. */
	readonly given = new Map<
		string,
		{ local: string } | { from: FileExports; name: string | null }
	>();
	/** The files all of whose exports are exported. */
	readonly all: FileExports[] = [];
	/** The names that types got in the file, which it imports under others. */
	readonly renamed = new Set<string>();
	/** The name the imports of other files have for it. */
	private readonly written: string;

	constructor(readonly file: HandFile) {
		this.written = this.module.toLowerCase();
	}

	/** The VBA module it becomes. */
	get module(): string {
		return moduleName(this.file.fileName);
	}

	/** Whether an import names it by the name of its module. */
	isNamed(source: string): boolean {
		return lastOf(source) === this.module.toLowerCase();
	}

	/** Whether an import of `name` is of this file. */
	isWritten(name: string): boolean {
		return this.written === name;
	}

	/** The import that declares a name, as a file of the project and a name of it. */
	imported(name: string, find: (source: string) => FileExports | undefined): Origin | null {
		for (const s of this.file.program.body) {
			if (s.type !== 'ImportDeclaration') continue;
			for (const sp of s.specifiers) {
				if (sp.local.name !== name) continue;
				const file = find(s.source.value);
				return file ? { file, name: importedName(sp) } : null;
			}
		}
		return null;
	}

	/** Where a name others import comes from, or null when the files do not say. */
	origin(name: string, seen = new Set<FileExports>()): Origin | null {
		const given = this.given.get(name);
		if (given && 'local' in given) return { file: this, name: given.local };
		if (seen.has(this)) return null;
		seen.add(this);
		if (given)
			return given.name === null
				? { file: given.from, name: null }
				: given.from.origin(given.name, seen);
		if (name === 'default') return null;
		for (const from of this.all) {
			const found = from.origin(name, seen);
			if (found) return found;
		}
		return null;
	}
}

export function importedName(sp: B.ImportDeclaration['specifiers'][number]): string | null {
	if (sp.type === 'ImportNamespaceSpecifier') return null;
	return sp.type === 'ImportSpecifier' ? word(sp.imported) : 'default';
}
