// How hand-written files share what they declare, in one form: `export` before the declaration, and
// imports of that name from the file that declares it. `export { a, b as c }`, `export default`,
// `export =` and re-exports (`export { a } from './x'`, `export * from './x'`) are written so in the
// syntax tree before anything reads it.
import type * as B from '@babel/types';
import { patternNames } from './desugar/steps/bindings';
import { exported, rewrite } from './desugar/rewrite';
import { declared, type HandFile } from './desugar/files';
import { namespaceUses } from './desugar/namespace-uses';
import type { NameAllocator } from './names-alloc';
import { START } from '../front/diagnostics';
import { moduleNameProblem } from '../bridge/vba-names';
import { constantKind } from './desugar/enum-values';
import {
	FileExports,
	identifier,
	importedName,
	lastOf,
	namesOf,
	word,
	type Origin,
} from './exports-file';
import { namesInside } from './names-inside';

export class PlainExports {
	private readonly files: readonly FileExports[];

	constructor(
		files: readonly HandFile[],
		private readonly names: NameAllocator,
	) {
		this.files = files.map((f) => new FileExports(f));
	}

	run(): void {
		const classes = new Set(
			this.files.flatMap((f) =>
				f.file.program.body.flatMap((s) => {
					const d = declared(s);
					return d.type === 'ClassDeclaration' ? namesOf(d).map((n) => n.toLowerCase()) : [];
				}),
			),
		);
		const hiding = namesInside(this.files.map((f) => f.file));
		for (const f of this.files) this.legalName(f, classes, hiding);
		for (const f of this.files) this.defaults(f);
		for (const f of this.files) this.lists(f);
		for (const f of this.files) this.imports(f);
	}

	/** The file of the project that a relative import names. */
	private readonly find = (source: string): FileExports | undefined => {
		if (!source.startsWith('.')) return undefined;
		const name = lastOf(source);
		// That is the host object, not a module of the project.
		if (/^(?:vba-)?host$/.test(name)) return undefined;
		const named = this.files.find((f) => f.isWritten(name));
		if (named) return named;
		// `./lib` is `lib/index.ts`; the files are known without their folders.
		const indexes = this.files.filter((f) => f.isWritten('index'));
		return indexes.length === 1 ? indexes[0] : undefined;
	};

	/**
	 * `user-service.ts` is the module userService: VBA has no such name as the file's. A file named
	 * like a class is another module than the class (`stack.ts` with `class Stack`, and more).
	 */
	private legalName(
		f: FileExports,
		classes: ReadonlySet<string>,
		hiding: ReadonlySet<string>,
	): void {
		const { file, module } = f;
		const isClass = classes.has(module.toLowerCase());
		if (isClass && isClassAlone(file)) return;
		const isHidden =
			(hiding.has(module.toLowerCase()) && this.isNamedByOthers(f)) || this.isHiddenByUser(f);
		const isTaken = isClass || isHidden;
		if (moduleNameProblem(module) === null && !isTaken) return;
		const letters = module
			.normalize('NFD')
			.replace(/[^A-Za-z0-9_]+(.)?/g, (_, next?: string) => next?.toUpperCase() ?? '')
			.replace(/^[\d_]+/, '');
		const isUsable =
			!isTaken && moduleNameProblem(letters) === null && !classes.has(letters.toLowerCase());
		const name = this.names.fresh(isUsable ? letters : `${letters || 'File'}Module`);
		file.fileName = `${name}.ts`;
		const message = isTaken
			? `${isClass ? 'A class' : 'A member, a parameter or a variable'} has the name ${module}: the module of ${module}.ts is ${name}`
			: `VBA has no module name ${JSON.stringify(module)}: it is ${name}`;
		file.bag.warning('substitute', message, START);
	}

	/** Whether other modules name the module: those of files that import it, and of its classes. */
	private isNamedByOthers(f: FileExports): boolean {
		const { body } = f.file.program;
		if (body.some((s) => declared(s).type === 'ClassDeclaration')) return true;
		return this.files.some(
			(other) =>
				other !== f &&
				other.file.program.body.some(
					(s) => s.type === 'ImportDeclaration' && this.find(s.source.value) === f,
				),
		);
	}

	/** Whether a file that imports the module has a variable or function of that name itself. */
	private isHiddenByUser(f: FileExports): boolean {
		const names = (s: B.Statement): (string | undefined)[] => {
			const d = declared(s);
			if (d.type === 'FunctionDeclaration') return [d.id?.name];
			if (d.type !== 'VariableDeclaration') return [];
			return d.declarations.flatMap((v) => patternNames(v.id).map((n) => n.name));
		};
		return this.files.some(({ file: { program } }) => {
			if (program === f.file.program) return false;
			const uses = program.body.some(
				(s) => s.type === 'ImportDeclaration' && this.find(s.source.value) === f,
			);
			const own = f.module.toLowerCase();
			return uses && program.body.some((s) => names(s).some((n) => n?.toLowerCase() === own));
		});
	}

	/** `export default` and `export =`, as a declaration with a name. */
	private defaults(f: FileExports): void {
		const { program } = f.file;
		program.body = program.body.flatMap((s): B.Statement[] => {
			const value =
				s.type === 'ExportDefaultDeclaration'
					? s.declaration
					: s.type === 'TSExportAssignment'
						? s.expression
						: null;
			if (!value) return [s];
			if (value.type === 'Identifier') {
				const specifier = {
					type: 'ExportSpecifier',
					local: value,
					exported: identifier('default'),
				};
				return [
					{
						...s,
						type: 'ExportNamedDeclaration',
						declaration: null,
						specifiers: [specifier],
					} as never,
				];
			}
			if (/^(?:Function|Class|TSInterface)Declaration$/.test(value.type)) {
				const d = value as B.FunctionDeclaration | B.ClassDeclaration;
				d.id ??= identifier(
					// A class alone in its file gives the module its name.
					d.type === 'ClassDeclaration' ? f.module : this.names.fresh('defaultExport'),
				);
				f.given.set('default', { local: d.id.name });
				return [Object.assign(exported(d), { loc: s.loc })];
			}
			const name = this.names.fresh('defaultExport');
			f.given.set('default', { local: name });
			const constant = {
				type: 'VariableDeclaration',
				kind: 'const',
				declarations: [
					{ type: 'VariableDeclarator', id: identifier(name), init: value, loc: s.loc },
				],
				loc: s.loc,
			} as unknown as B.VariableDeclaration;
			return [Object.assign(exported(constant), { loc: s.loc })];
		});
	}

	/** `export { a, b as c }`, with or without a file they come from, and `export * from`. */
	private lists(f: FileExports): void {
		const { program } = f.file;
		const wanted = new Set<string>();
		const top = new Set(program.body.flatMap((s) => namesOf(declared(s))));
		for (const s of program.body)
			if (s.type === 'ExportNamedDeclaration' && s.declaration)
				for (const name of namesOf(s.declaration)) f.given.set(name, { local: name });
		program.body = program.body.filter((s) => {
			if (s.type === 'ExportAllDeclaration') {
				const from = this.find(s.source.value);
				if (from) f.all.push(from);
				return !from;
			}
			if (s.type !== 'ExportNamedDeclaration' || s.declaration) return true;
			s.specifiers = s.specifiers.filter((sp) => !this.specifier(f, s, sp, top, wanted));
			return s.specifiers.length > 0;
		});
		program.body = program.body.flatMap((s) => exposed(s, wanted));
	}

	/** Notes one name of an export list; false when nothing says what it is. */
	private specifier(
		f: FileExports,
		s: B.ExportNamedDeclaration,
		sp: B.ExportNamedDeclaration['specifiers'][number],
		top: ReadonlySet<string>,
		wanted: Set<string>,
	): boolean {
		const name = word(sp.exported);
		if (s.source) {
			const from = this.find(s.source.value);
			if (!from || sp.type === 'ExportDefaultSpecifier') return false;
			f.given.set(name, { from, name: sp.type === 'ExportSpecifier' ? word(sp.local) : null });
			return true;
		}
		if (sp.type !== 'ExportSpecifier') return false;
		const local = word(sp.local);
		if (top.has(local)) {
			wanted.add(local);
			f.given.set(name, { local });
			return true;
		}
		const from = f.imported(local, this.find);
		if (!from) return false;
		f.given.set(name, { from: from.file, name: from.name });
		return true;
	}

	/** Imports name the declaration itself, in the file that has it. */
	private imports(f: FileExports): void {
		const { program } = f.file;
		program.body = program.body.flatMap((s): B.Statement[] => {
			const target = s.type === 'ImportDeclaration' ? this.find(s.source.value) : undefined;
			if (s.type !== 'ImportDeclaration' || !target) return [s];
			const moved: B.Statement[] = [];
			const own = s.specifiers.filter((sp) => {
				const name = importedName(sp);
				if (name === null) moved.push(...this.members(f, sp.local.name, target));
				const from = name === null ? { file: target, name } : target.origin(name);
				if (!from) return true;
				if (from.file === target && from.name === name && target.isNamed(s.source.value)) {
					sp.local = this.ownName(f, sp.local, from);
					return true;
				}
				moved.push(importOf(s, this.ownName(f, sp.local, from), from));
				return false;
			});
			return own.length || !s.specifiers.length ? [{ ...s, specifiers: own }, ...moved] : moved;
		});
	}

	/**
	 * A class or an enum keeps its own name in the file that imports it under another (a VBA type has
	 * one name), unless the file has that name for something else.
	 */
	private ownName(f: FileExports, local: B.Identifier, { file, name }: Origin): B.Identifier {
		if (name === null || name === local.name) return local;
		const type = file.file.program.body.map(declared).find((d) => namesOf(d).includes(name));
		if (!type || !/^(?:Class|TSEnum|TSInterface|TSTypeAlias)Declaration$/.test(type.type))
			return local;
		const uses: B.Identifier[] = [];
		const other = f.imported(name, this.find);
		const isSame = other?.file === file && other.name === name;
		let taken = false;
		rewrite(f.file.program, (n, parent, key) => {
			if (n.type !== 'Identifier') return;
			const label = (key === 'property' || key === 'key') && !parent?.['computed'];
			if (label || parent?.type === 'ImportSpecifier') return;
			if (n.name === name && !isSame) taken = true;
			if (n.name === local.name) uses.push(n);
		});
		// (Two imports of one type end up with the one name.)
		if (taken && !f.renamed.has(name)) return local;
		f.renamed.add(name);
		for (const use of uses) use.name = name;
		return identifier(name);
	}

	/** `all.start`, where `import * as all` is of a file that exports `run as start`. */
	private members(f: FileExports, space: string, target: FileExports): B.Statement[] {
		const added = new Map<FileExports, string>();
		for (const use of namespaceUses(f.file.program, (name) => name === space)) {
			const from = target.origin(use.name.name);
			if (!from || from.name === null) continue;
			if (from.file !== target) {
				const name = added.get(from.file) ?? this.names.fresh(from.file.module);
				added.set(from.file, name);
				use.space.name = name;
			}
			use.name.name = from.name;
		}
		return [...added].map(([file, name]) =>
			importOf(f.file.program, identifier(name), { file, name: null }),
		);
	}
}

function importOf(at: B.Node, local: B.Identifier, from: Origin): B.ImportDeclaration {
	const specifier =
		from.name === null
			? { type: 'ImportNamespaceSpecifier', local }
			: { type: 'ImportSpecifier', local, imported: identifier(from.name) };
	return {
		type: 'ImportDeclaration',
		source: { type: 'StringLiteral', value: `./${from.file.module}` },
		specifiers: [specifier],
		loc: at.loc,
	} as unknown as B.ImportDeclaration;
}

/** A declaration with `export` before the names a list exports. */
function exposed(s: B.Statement, wanted: ReadonlySet<string>): B.Statement[] {
	const names = s.type === 'ExportNamedDeclaration' ? [] : namesOf(s).filter((n) => wanted.has(n));
	if (!names.length) return [s];
	if (s.type !== 'VariableDeclaration' || names.length === s.declarations.length)
		return [Object.assign(exported(s as B.Declaration), { loc: s.loc })];
	return s.declarations.map((v) => {
		const one = { ...s, declarations: [v] };
		const shared = v.id.type === 'Identifier' && wanted.has(v.id.name);
		return shared ? Object.assign(exported(one), { loc: s.loc }) : one;
	});
}

/** A file that holds one class, and no more than types beside it, is the module of that class. */
export function isClassAlone({ program }: HandFile): boolean {
	const held = program.body
		.map((s) => (s.type === 'ExportDefaultDeclaration' ? s.declaration : declared(s)))
		.filter(
			(d) =>
				!/^(?:ImportDeclaration|TSInterface|TSTypeAlias|TSEnum|Empty)/.test(d.type) ||
				(d.type === 'TSEnumDeclaration' && constantKind(d) !== null),
		);
	return held.length === 1 && held[0]?.type === 'ClassDeclaration';
}
