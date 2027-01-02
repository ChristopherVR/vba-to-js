// The hand-written files of a project as the desugaring passes see them, and what they say about
// the changes they make.
import type * as B from '@babel/types';
import type { DiagnosticBag } from '../../front/diagnostics';
import type { NameAllocator } from '../names-alloc';
import { spanOf } from '../source';
import { exported, find, isNode } from './rewrite';

export interface HandFile {
	/** The file, which names its module: a pass can give it another name. */
	fileName: string;
	readonly program: B.Program;
	readonly bag: DiagnosticBag;
	/** Whether nothing in it says what a value is: plain JavaScript. */
	untyped?: boolean;
}

/** Whether a file is plain JavaScript: by its name, or as its functions say nothing of what they take. */
export function isUntyped({ fileName, program }: HandFile): boolean {
	if (/\.[cm]?js$/i.test(fileName)) return true;
	const isSaid = (n: B.Node): n is B.Node => n.type.startsWith('TS');
	const takes = (n: B.Node): n is B.Function =>
		/^(?:FunctionDeclaration|ClassMethod)$/.test(n.type) &&
		(n as B.Function).params.some((p) => p.type === 'Identifier');
	return !find(program, isSaid).length && find(program, takes).length > 0;
}

/** A class of the project, with the statement that declares it. */
export interface ClassPlace {
	readonly file: HandFile;
	readonly node: B.ClassDeclaration;
	readonly name: string;
}

export const moduleName = (fileName: string): string =>
	fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');

export class Project {
	constructor(
		readonly files: readonly HandFile[],
		/** Every name of the project; a pass takes the ones it makes up from here. */
		readonly names: NameAllocator,
	) {}

	/** Whether an async function of the program is written as a generator. */
	drivesSteps = false;

	/** What `e.code = ...` adds to errors that are made with `new Error(...)`. */
	errorDetails: ReadonlySet<string> = new Set();

	/** What a program gives an error that it has caught: `Object.assign(e, { job })`. */
	caughtDetails: ReadonlySet<string> = new Set();

	/** The class that arrays with two names live in, when the program has one. */
	listClass: string | null = null;
	/** Whether a function that is kept changes an array that something else holds too. */
	changesLater = false;

	classes(): ClassPlace[] {
		return this.files.flatMap((file) =>
			file.program.body.flatMap((s) => {
				const node = declared(s);
				return node.type === 'ClassDeclaration' && node.id
					? [{ file, node, name: node.id.name }]
					: [];
			}),
		);
	}

	/** The function a name stands for at the top level of any file. */
	functionNamed(name: string): B.FunctionDeclaration | undefined {
		for (const { program } of this.files)
			for (const s of program.body) {
				const d = declared(s);
				if (d.type === 'FunctionDeclaration' && d.id?.name === name) return d;
			}
		return undefined;
	}

	/** What a type alias stands for. */
	aliasNamed(name: string): B.TSType | null {
		return this.aliasOf(name)?.typeAnnotation ?? null;
	}

	aliasOf(name: string): B.TSTypeAliasDeclaration | null {
		for (const { program } of this.files)
			for (const s of program.body) {
				const d = declared(s);
				if (d.type === 'TSTypeAliasDeclaration' && d.id.name === name) return d;
			}
		return null;
	}

	note(file: HandFile, node: B.Node, message: string): void {
		file.bag.warning('substitute', message, spanOf(node));
	}

	/** Says that a node has no VBA form. */
	refuse(file: HandFile, node: B.Node, message: string): void {
		file.bag.error('unsupported', message, spanOf(node));
	}

	/** Gives a file another module name, which the imports of it say too. */
	rename(file: HandFile, name: string): void {
		const old = moduleName(file.fileName).toLowerCase();
		file.fileName = `${name}.ts`;
		for (const { program } of this.files)
			for (const s of program.body) {
				if (s.type !== 'ImportDeclaration' || !s.source.value.startsWith('.')) continue;
				if (moduleName(s.source.value).toLowerCase() === old)
					s.source = { type: 'StringLiteral', value: `./${name}` } as B.StringLiteral;
			}
	}

	/** Makes the names `file` declares at its top level known to `user`, a file that needs them. */
	share(file: HandFile, user: HandFile, names: readonly string[]): void {
		if (file === user) return;
		const known = new Set(
			user.program.body.flatMap((s) =>
				s.type === 'ImportDeclaration' ? s.specifiers.map((x) => x.local.name) : [],
			),
		);
		const missing = names.filter((name) => !known.has(name));
		if (!missing.length) return;
		file.program.body = file.program.body.map((s) =>
			(s.type === 'FunctionDeclaration' && s.id && missing.includes(s.id.name)) ||
			(s.type === 'VariableDeclaration' &&
				s.declarations.some((v) => v.id.type === 'Identifier' && missing.includes(v.id.name)))
				? Object.assign(exported(s), { loc: s.loc })
				: s,
		);
		user.program.body.unshift({
			type: 'ImportDeclaration',
			source: { type: 'StringLiteral', value: `./${moduleName(file.fileName)}` },
			specifiers: missing.map((name) => ({
				type: 'ImportSpecifier',
				local: { type: 'Identifier', name },
				imported: { type: 'Identifier', name },
			})),
		} as unknown as B.ImportDeclaration);
	}
}

/** The declaration a top-level statement holds. */
export const declared = (s: B.Statement): B.Statement =>
	(s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration') &&
	isNode(s.declaration)
		? (s.declaration as B.Statement)
		: s;
