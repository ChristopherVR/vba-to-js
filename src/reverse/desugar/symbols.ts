// Symbols: a text no other value has, made by the support module (support-symbols.ts), so that one is
// a key of a Dictionary like any other text. Where a program gives an object a symbol as a key, what
// lists the keys of an object leaves symbols out, as TypeScript does.
import type * as B from '@babel/types';
import { spanOf } from '../source';
import { ownNamesOf } from './globals';
import type { HandFile, Project } from './files';
import { find, rewrite, typed, type Made } from './rewrite';
import { keyword, support, typeRef } from './support-call';

export function symbols(project: Project): void {
	const files = project.files.filter((file) => !ownNamesOf(file).has('Symbol'));
	const known = new Set<string>();
	let made = false;
	for (const file of files)
		rewrite(file.program, (n) => {
			if (n.type === 'TSSymbolKeyword') return typeRef(' Symbol');
			if (n.type !== 'CallExpression') return;
			const written = create(project, file, n);
			made ||= written !== undefined;
			return written;
		});
	if (!made) return;
	for (const { program } of project.files)
		for (const n of find(program, (x): x is B.UnaryExpression => x.type === 'UnaryExpression'))
			if (n.operator === 'typeof') (n as Made).symbols = true;
	for (const { program } of project.files)
		find(program, (n): n is B.Node => {
			if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && isSymbol(n.init)) {
				known.add(n.id.name);
				// Other files see the type of a constant, not what it is given.
				n.id.typeAnnotation ??= typed(typeRef(' Symbol'));
			}
			if (n.type === 'Identifier' && n.typeAnnotation?.type === 'TSTypeAnnotation') {
				const names = find(n.typeAnnotation, (i): i is B.Identifier => i.type === 'Identifier');
				if (names.some((i) => i.name === ' Symbol')) known.add(n.name);
			}
			return false;
		});
	const names = (e: B.Node): boolean =>
		isSymbol(e) || (e.type === 'Identifier' && known.has(e.name));
	for (const { node, file } of project.classes())
		for (const m of node.body.body)
			if ('computed' in m && m.computed && 'key' in m && names(m.key as B.Node))
				file.bag.error(
					'subset',
					'A class member named by a symbol has no VBA form (a class module has names only): give it a plain name',
					spanOf(m),
				);
	const asKey = (n: B.Node): boolean =>
		(n.type === 'MemberExpression' && n.computed && names(n.property)) ||
		(n.type === 'ObjectProperty' && !!n.computed && names(n.key));
	if (project.files.some(({ program }) => find(program, (n): n is B.Node => asKey(n)).length))
		for (const file of project.files) listings(file);
}

const isSymbol = (e: B.Node | null | undefined): boolean =>
	e?.type === 'CallExpression' &&
	e.callee.type === 'Identifier' &&
	/^ support Symbol(?:New|For)$/.test(e.callee.name);

function create(project: Project, file: HandFile, n: B.CallExpression): B.Node | undefined {
	const { callee, arguments: args } = n;
	if (callee.type === 'Identifier' && callee.name === 'Symbol') {
		project.note(file, n, 'A symbol is a text no other value has');
		return support('SymbolNew', args, typeRef(' Symbol'));
	}
	if (callee.type !== 'MemberExpression' || callee.computed) return undefined;
	if (callee.object.type !== 'Identifier' || callee.object.name !== 'Symbol') return undefined;
	const { name } = callee.property as B.Identifier;
	if (name === 'for') return support('SymbolFor', args, typeRef(' Symbol'));
	return name === 'keyFor' ? support('SymbolKeyFor', args) : undefined;
}

/** What lists the keys of an object, without its symbols. */
function listings({ program }: HandFile): void {
	const any = { type: 'TSArrayType', elementType: keyword('Any') } as B.TSArrayType;
	rewrite(program, (n) => {
		if (n.type === 'ForInStatement') {
			const { left } = n;
			if (left.type !== 'VariableDeclaration') return;
			const keys = support('PlainKeys', [n.right], any);
			return {
				...n,
				type: 'ForOfStatement',
				right: keys,
				await: false,
			} as unknown as B.ForOfStatement;
		}
		if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return;
		const { object, property } = n.callee;
		if (object.type !== 'Identifier' || n.callee.computed || n.arguments.length < 1) return;
		const { name } = property as B.Identifier;
		if (object.name === 'JSON' && name === 'stringify') {
			const [value, ...rest] = n.arguments;
			n.arguments = [support('PlainObject', [value as B.Node], typeRef('Object')), ...rest];
			return;
		}
		if (object.name !== 'Object') return;
		const procedure = { keys: 'PlainKeys', values: 'PlainValues', entries: 'PlainEntries' }[name];
		if (procedure) return support(procedure, n.arguments, any);
		if (name === 'getOwnPropertySymbols') return support('SymbolKeys', n.arguments, any);
	});
}
