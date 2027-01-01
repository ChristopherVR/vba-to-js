// The names of a program's types as VBA can have them. `class Event` and `enum Option` have the name of
// a keyword, `class Collection` that of something VBA has itself, and two files can each have a
// `class Item`, where a VBA project has one of a name. Such a type gets another name, in the file that
// declares it and wherever it is imported from there, also through a file that only exports it again.
import type * as B from '@babel/types';
import { isActing } from '../acting-types';
import { isVbaKeyword } from '../../bridge/vba-names';
import type { NameAllocator } from '../names-alloc';
import { spanOf } from '../source';
import type { ClassOrigin } from './class-origin';
import { declared, moduleName, type HandFile } from './files';
import { find, rewrite } from './rewrite';

const OWN = new Set(['object', 'collection']);

type TypeDeclaration =
	| B.ClassDeclaration
	| B.TSInterfaceDeclaration
	| B.TSEnumDeclaration
	| B.TSTypeAliasDeclaration;

const isType = (n: B.Node): n is TypeDeclaration =>
	/^(?:ClassDeclaration|TSInterfaceDeclaration|TSEnumDeclaration)$/.test(n.type) ||
	(n.type === 'TSTypeAliasDeclaration' && n.typeAnnotation.type === 'TSTypeLiteral');

/** Whether a type is one that other modules see: a class, an enum, an interface, what is exported. */
const isShared = (n: TypeDeclaration, exported: ReadonlySet<B.Node>): boolean =>
	exported.has(n) ||
	n.type === 'ClassDeclaration' ||
	n.type === 'TSEnumDeclaration' ||
	(n.type === 'TSInterfaceDeclaration' && isActing(n.body));

const word = (n: B.Identifier | B.StringLiteral): string =>
	n.type === 'Identifier' ? n.name : n.value;

/** The file of the program that an import names. */
export function fileOf(files: readonly HandFile[], source: string): HandFile | undefined {
	if (!/^\.{0,2}\//.test(source)) return undefined;
	const name = moduleName(`${source}.ts`);
	return files.find((f) => moduleName(f.fileName) === name);
}

export function ownTypeNames(files: readonly HandFile[], names: NameAllocator): void {
	new OwnTypeNames(files, names).run();
}

class OwnTypeNames {
	/** The other name of the types of each file. */
	private readonly given = new Map<HandFile, Map<string, string>>();
	/** The changes of imports, made once all of them have been read. */
	private readonly edits: (() => void)[] = [];

	constructor(
		private readonly files: readonly HandFile[],
		private readonly names: NameAllocator,
	) {}

	run(): void {
		const known = new Map<string, HandFile>();
		for (const file of this.files) {
			const given = new Map<string, string>();
			this.given.set(file, given);
			const exported = new Set<B.Node>(
				file.program.body.flatMap((s) => (/^Export/.test(s.type) ? declared(s) : [])),
			);
			for (const n of find(file.program, isType)) {
				const name = n.id?.name;
				if (!name || given.has(name)) continue;
				const key = name.toLowerCase();
				const other = known.get(key);
				if (isVbaKeyword(name) || OWN.has(key)) {
					const made = this.names.fresh(
						`${name}${n.type === 'ClassDeclaration' ? 'Class' : 'Type'}`,
					);
					given.set(name, made);
					this.says(file, n, `Visual Basic has ${name} as a word of its own: the type is ${made}`);
				} else if (other && other !== file && isShared(n, exported)) {
					const made = this.names.fresh(name);
					given.set(name, made);
					this.says(
						file,
						n,
						`${moduleName(other.fileName)} has a type ${name} too, and a VBA project has one of a name: this one is ${made}`,
					);
				} else if (isShared(n, exported)) known.set(key, file);
			}
		}
		if (![...this.given.values()].some((g) => g.size)) return;
		const changes = this.files.map((file) => this.changesOf(file));
		for (const edit of this.edits) edit();
		this.files.forEach((file, i) => rename(file.program, changes[i] as Map<string, string>));
	}

	private says(file: HandFile, n: B.Node, message: string): void {
		file.bag.warning('substitute', message, spanOf(n));
	}

	/** The name others import now for what a file exports as `name`. */
	private nowAs(file: HandFile, name: string, seen = new Set<HandFile>()): string {
		if (seen.has(file)) return name;
		seen.add(file);
		const { body } = file.program;
		if (body.some((s) => isNamed(declared(s), name)))
			return this.given.get(file)?.get(name) ?? name;
		for (const s of body) {
			if (s.type === 'ExportAllDeclaration') {
				const from = fileOf(this.files, s.source.value);
				const now = from ? this.nowAs(from, name, seen) : name;
				if (now !== name) return now;
			}
			if (s.type !== 'ExportNamedDeclaration') continue;
			for (const x of s.specifiers) {
				if (x.type !== 'ExportSpecifier' || word(x.exported) !== name) continue;
				if (x.local.name !== name) return name;
				const from = s.source ? fileOf(this.files, s.source.value) : this.importedFrom(file, name);
				return from ? this.nowAs(from, name, seen) : (this.given.get(file)?.get(name) ?? name);
			}
		}
		return name;
	}

	/** The file a name is imported from, under the same name. */
	private importedFrom(file: HandFile, name: string): HandFile | undefined {
		for (const s of file.program.body)
			if (s.type === 'ImportDeclaration')
				for (const x of s.specifiers)
					if (x.type === 'ImportSpecifier' && x.local.name === name && word(x.imported) === name)
						return fileOf(this.files, s.source.value);
		return undefined;
	}

	/** The names that change in a file: those of its types, and of those it imports by their name. */
	private changesOf(file: HandFile): Map<string, string> {
		const out = new Map(this.given.get(file));
		for (const s of file.program.body) {
			const source =
				s.type === 'ImportDeclaration' || s.type === 'ExportNamedDeclaration' ? s.source : null;
			const from = source && fileOf(this.files, source.value);
			if (!from) continue;
			for (const x of (s as B.ImportDeclaration | B.ExportNamedDeclaration).specifiers) {
				if (x.type === 'ImportSpecifier') {
					const name = word(x.imported);
					const now = this.nowAs(from, name);
					if (now === name) continue;
					if (x.local.name === name) out.set(name, now);
					const { imported } = x;
					this.edits.push(() => {
						x.imported = { ...imported, type: 'Identifier', name: now } as B.Identifier;
					});
				} else if (x.type === 'ExportSpecifier') {
					const { name } = x.local;
					const now = this.nowAs(from, name);
					const { exported, local } = x;
					this.edits.push(() => {
						if (word(exported) === name) x.exported = { ...exported, name: now } as B.Identifier;
						x.local = { ...local, name: now };
					});
				}
			}
		}
		return out;
	}
}

const isNamed = (d: B.Node, name: string): boolean => isType(d) && d.id?.name === name;

function rename(program: B.Program, names: ReadonlyMap<string, string>): void {
	if (!names.size) return;
	rewrite(program, (n, parent, key) => {
		if (n.type === 'ClassDeclaration' && n.id && names.has(n.id.name))
			(n.body as ClassOrigin).named = n.id.name;
		if (n.type === 'ExportNamedDeclaration' && n.source) return false;
		if (n.type === 'ObjectProperty' && n.shorthand && n.value.type === 'Identifier')
			n.shorthand = !names.has(n.value.name);
		if (n.type !== 'Identifier' || !names.has(n.name) || key === 'imported') return undefined;
		const isMember =
			((key === 'property' || key === 'key') && !(parent as B.MemberExpression).computed) ||
			parent?.type === 'TSEnumMember';
		if (!isMember && !(key === 'right' && parent?.type === 'TSQualifiedName'))
			n.name = names.get(n.name) as string;
		return undefined;
	});
}
