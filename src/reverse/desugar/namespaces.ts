// `namespace Shapes { export function area(...) ... }`: a module of VBA is what a namespace is, so
// each one becomes a file of its own that the file it was in imports as a whole. Every other pass
// knows `import * as Shapes` already. A nested one is imported by the namespace around it.
import type * as B from '@babel/types';
import { namesOf } from '../exports-file';
import type { TsSource } from '../source';
import { declared, moduleName } from './files';
import { namespaceUses } from './namespace-uses';
import { exported, id, rewrite } from './rewrite';

export interface SplitFile {
	readonly fileName: string;
	source: TsSource;
}

type Space = B.TSModuleDeclaration & { id: B.Identifier };

const isSpace = (s: B.Statement): s is Space =>
	s.type === 'TSModuleDeclaration' && s.id.type === 'Identifier' && !s.declare && !!s.body;

/** The statements of a namespace; those of `namespace A.B { ... }` are one namespace, `B`. */
function bodyOf({ body }: Space): B.Statement[] {
	const inner = body as B.TSModuleBlock | B.TSModuleDeclaration;
	return inner.type === 'TSModuleBlock' ? inner.body : [exported(inner)];
}

const importOf = (from: string, specifiers: readonly B.Node[]): B.ImportDeclaration =>
	({
		type: 'ImportDeclaration',
		source: { type: 'StringLiteral', value: `./${from}` },
		specifiers,
	}) as unknown as B.ImportDeclaration;

const whole = (name: string): B.Node =>
	({ type: 'ImportNamespaceSpecifier', local: id(name) }) as B.ImportNamespaceSpecifier;

/** The names a file uses, but for those of members and keys. */
function usedIn(body: readonly B.Statement[]): Set<string> {
	const out = new Set<string>();
	for (const s of body)
		rewrite({ type: 'BlockStatement', body: [s] } as unknown as B.Node, (n, parent, key) => {
			if (n.type !== 'Identifier') return undefined;
			const isKey =
				(key === 'property' || key === 'key') && !(parent as B.MemberExpression).computed;
			const isShort = parent?.type === 'ObjectProperty' && parent.shorthand;
			if (!isKey || isShort) out.add(n.name);
			return undefined;
		});
	return out;
}

/** Takes the namespaces out of the files; gives the new files, by the place of the one each was in. */
export function splitNamespaces(
	files: readonly (SplitFile | null)[],
): { readonly file: SplitFile; readonly from: number }[] {
	const out: { file: SplitFile; from: number }[] = [];
	const taken = new Set(files.flatMap((f) => (f ? [moduleName(f.fileName).toLowerCase()] : [])));
	const left = files.flatMap((file, from) => (file ? [{ file, from }] : []));
	for (let next = left.shift(); next; next = left.shift())
		for (const file of split(next.file, taken)) {
			const made = { file, from: next.from };
			out.push(made);
			left.push(made);
		}
	return out;
}

function split(file: SplitFile, taken: Set<string>): SplitFile[] {
	const { program } = file.source;
	if (!program?.body.some((s) => isSpace(declared(s)))) return [];
	const groups = new Map<string, { list: Space[]; isExported: boolean }>();
	const values = new Set<string>();
	for (const s of program.body) {
		const d = declared(s);
		if (isSpace(d)) {
			const group = groups.get(d.id.name) ?? { list: [], isExported: false };
			group.list.push(d);
			group.isExported ||= d !== s;
			groups.set(d.id.name, group);
		} else if (d.type !== 'TSInterfaceDeclaration' && d.type !== 'TSTypeAliasDeclaration')
			for (const name of namesOf(d)) values.add(name);
	}
	const own = moduleName(file.fileName);
	const made: SplitFile[] = [];
	const imports: B.Statement[] = [];
	for (const [name, { list, isExported }] of groups) {
		// (One that adds to a class, a function or an enum has no module of its own.)
		if (values.has(name) || taken.has(name.toLowerCase())) continue;
		taken.add(name.toLowerCase());
		const spans = list.flatMap((d) => (d.loc ? [d.loc] : []));
		const isInside = (c: B.Comment): boolean =>
			spans.some(
				(l) =>
					(c.loc?.start.index ?? -1) > l.start.index && (c.loc?.start.index ?? -1) < l.end.index,
			);
		const { comments } = file.source;
		const inner = { ...program, body: list.flatMap(bodyOf) } as B.Program;
		for (const use of namespaceUses(inner, (n) => n === name)) toOwn(inner, use.node, use.name);
		made.push({
			fileName: file.fileName.replace(/[^\\/]*$/, `${name}.ts`),
			source: { ...file.source, program: inner, comments: comments.filter(isInside) },
		});
		file.source = { ...file.source, comments: comments.filter((c) => !isInside(c)) };
		program.body = program.body.filter((s) => !list.includes(declared(s) as Space));
		imports.push(importOf(name, [whole(name)]));
		if (isExported)
			imports.push({
				type: 'ExportNamedDeclaration',
				source: { type: 'StringLiteral', value: `./${name}` },
				specifiers: [{ type: 'ExportNamespaceSpecifier', exported: id(name) }],
			} as unknown as B.ExportNamedDeclaration);
	}
	program.body.unshift(...imports);
	for (const { source } of made) borrow(program, own, source.program as B.Program);
	return made;
}

/** `Shapes.area` within the namespace itself is `area`. */
function toOwn(program: B.Program, use: B.Node, name: B.Identifier): void {
	rewrite(program, (n) => {
		if (n !== use) return undefined;
		return { ...name };
	});
}

/** Imports what the statements of a namespace use of the file that it was in. */
function borrow(outer: B.Program, own: string, inner: B.Program): void {
	const has = new Set(inner.body.flatMap((s) => namesOf(declared(s))));
	const used = usedIn(inner.body);
	const wants = (name: string): boolean => used.has(name) && !has.has(name);
	const imports: B.Statement[] = [];
	const names: string[] = [];
	outer.body = outer.body.map((s) => {
		if (s.type === 'ImportDeclaration') {
			const specifiers = s.specifiers.filter((x) => wants(x.local.name));
			if (specifiers.length) imports.push({ ...s, specifiers });
			return s;
		}
		const wanted = namesOf(declared(s)).filter(wants);
		if (!wanted.length) return s;
		names.push(...wanted);
		return s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration'
			? s
			: (Object.assign(exported(s as B.Declaration), { loc: s.loc }) as B.Statement);
	});
	if (names.length)
		imports.push(
			importOf(
				own,
				[...new Set(names)].map(
					(name) =>
						({ type: 'ImportSpecifier', local: id(name), imported: id(name) }) as B.ImportSpecifier,
				),
			),
		);
	inner.body.unshift(...imports);
}
