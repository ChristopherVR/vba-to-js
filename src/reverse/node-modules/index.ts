// What a program takes of Node's own modules and VBA has nothing for, as files of the program in
// TypeScript, which are converted like the others: `require('path')`, `import assert from 'node:assert'`.
import type * as B from '@babel/types';
import { find, id, keyName, member, rewrite } from '../desugar/rewrite';
import { Bindings } from '../desugar/steps/bindings';
import { keyword, listOf, support } from '../desugar/support-call';
import { identifiersIn } from '../names-alloc';
import type { TsModuleInput } from '../options';
import { asked, asText, namesNode } from './asking';
import { eventsModule } from './events';
import { folderOptions } from './folder-options';
import { functionModule } from './functions';
import { mainGuards } from './main-guards';
import { MODULES } from './refusal';

interface Parsed {
	readonly source: { readonly program: B.Program | null };
}

/** Names the files of the modules where the program asks Node for them; gives those files. */
export function nodeModules(files: readonly Parsed[]): TsModuleInput[] {
	const programs = files.flatMap(({ source }) => source.program ?? []);
	const used = new Set<string>();
	for (const p of programs) {
		mainGuards(p);
		ownFolder(p);
		identifiersIn(p, used);
		filePromises(p);
		folderOptions(p);
		globalProcess(p);
	}
	return [eventsModule(programs, used), ...MODULES.map((m) => functionModule(programs, m))].filter(
		(m) => m !== null,
	);
}

const ofCall = (path: string): B.CallExpression =>
	({
		type: 'CallExpression',
		callee: id('require'),
		arguments: [asText(path)],
	}) as B.CallExpression;

const nameOf = (n: B.MemberExpression): string | null =>
	keyName({ key: n.property, computed: n.computed } as unknown as B.Node);

/** `require('fs').promises`, `import { promises as fs } from 'fs'`: the module `fs/promises`. */
function filePromises(program: B.Program): void {
	const isFs = namesNode('fs');
	rewrite(program, (n) => {
		if (n.type === 'MemberExpression' && asked(n.object, isFs) && nameOf(n) === 'promises')
			return ofCall('fs/promises');
		if (n.type === 'VariableDeclarator' && n.id.type === 'ObjectPattern' && asked(n.init, isFs)) {
			const [only, more] = n.id.properties;
			if (only?.type !== 'ObjectProperty' || more || keyName(only) !== 'promises') return undefined;
			if (only.value.type !== 'Identifier') return undefined;
			n.id = only.value;
			n.init = ofCall('fs/promises');
		}
		if (n.type === 'ImportDeclaration' && isFs(n.source.value)) {
			const [only, more] = n.specifiers;
			if (only?.type !== 'ImportSpecifier' || more) return undefined;
			if ((only.imported as B.Identifier).name !== 'promises') return undefined;
			n.source = asText('fs/promises');
			n.specifiers = [
				{ type: 'ImportNamespaceSpecifier', local: only.local } as B.ImportNamespaceSpecifier,
			];
		}
		return undefined;
	});
}

const isNamed = (n: B.Node, name: string): n is B.Identifier =>
	n.type === 'Identifier' && n.name === name;

/** `__dirname`: a module of VBA has no file, so it is the folder that the run is in. */
function ownFolder(program: B.Program): void {
	if (!find(program, (n): n is B.Identifier => isNamed(n, '__dirname')).length) return;
	const names = new Bindings(program);
	rewrite(program, (n, _, key) =>
		isNamed(n, '__dirname') && !names.of(n) && key !== 'key' && key !== 'property'
			? ({
					type: 'CallExpression',
					callee: member(id('process'), 'cwd'),
					arguments: [],
				} as unknown as B.CallExpression)
			: undefined,
	);
}

/** The global `process` as a module that the file asks for, and its parts as calls. */
function globalProcess(program: B.Program): void {
	const uses = find(program, (n): n is B.Identifier => isNamed(n, 'process'));
	if (!uses.length) return;
	const names = new Bindings(program);
	const isGlobal = find(
		program,
		(n): n is B.MemberExpression => n.type === 'MemberExpression' && isNamed(n.object, 'process'),
	).some((n) => !names.of(n.object));
	if (isGlobal) program.body.unshift(asking(program));
	const isProcess = (n: B.Node): boolean => {
		if (n.type !== 'Identifier' || n.name !== 'process') return false;
		const b = names.of(n);
		return (
			!b ||
			b.kind === 'import' ||
			asked((b.node as B.VariableDeclarator).init, namesNode('process'))
		);
	};
	const part = (n: B.Node | null | undefined, name: string): boolean =>
		n?.type === 'MemberExpression' && isProcess(n.object) && nameOf(n) === name;
	const variable = (name: B.Node): B.CallExpression =>
		({
			type: 'CallExpression',
			callee: member(id('process'), 'variable'),
			arguments: [name],
		}) as unknown as B.CallExpression;
	rewrite(program, (n, parent, key) => {
		if (n.type === 'VariableDeclarator' && n.id.type === 'ObjectPattern' && part(n.init, 'env')) {
			const keys = n.id.properties.map((p) => (p.type === 'ObjectProperty' ? keyName(p) : null));
			if (!keys.every((k) => k !== null)) return undefined;
			n.init = {
				type: 'ObjectExpression',
				properties: keys.map((k) => ({
					...{ type: 'ObjectProperty', key: id(k), value: variable(asText(k)) },
					...{ computed: false, shorthand: false },
				})),
			} as unknown as B.ObjectExpression;
			return undefined;
		}
		if (n.type !== 'MemberExpression') return undefined;
		const isStream = part(n.object, 'stdout') || part(n.object, 'stderr');
		if (isStream && nameOf(n) === 'write' && key === 'callee')
			return member(id('process'), 'print');
		const isStored = key === 'left' && parent?.type === 'AssignmentExpression';
		if (!part(n.object, 'env') || isStored) return undefined;
		const name = nameOf(n);
		return variable(name === null ? n.property : asText(name));
	});
}

/** `const process = require('process');`, or the import in a file that has such. */
function asking(program: B.Program): B.Statement {
	const isModule = program.body.some((s) => /^(?:Import|Export)/.test(s.type));
	return (isModule
		? {
				type: 'ImportDeclaration',
				source: asText('process'),
				specifiers: [{ type: 'ImportNamespaceSpecifier', local: id('process') }],
			}
		: {
				type: 'VariableDeclaration',
				kind: 'const',
				declarations: [{ type: 'VariableDeclarator', id: id('process'), init: ofCall('process') }],
			}) as unknown as B.Statement;
}

const GIVES: Readonly<Record<string, B.TSType>> = {
	PathKind: keyword('String'),
	ReadText: keyword('String'),
	EnvironText: keyword('String'),
	CurrentFolder: keyword('String'),
	FileSize: keyword('Number'),
	FolderNames: listOf(keyword('String')),
};

/** Writes `$ReadText(path)` in one of these files as the call of the support module that it is. */
export function supportOf(program: B.Program | null): void {
	if (!program) return;
	rewrite(program, (n) =>
		n.type === 'CallExpression' && n.callee.type === 'Identifier' && /^\$[A-Z]/.test(n.callee.name)
			? support(n.callee.name.slice(1), n.arguments, GIVES[n.callee.name.slice(1)])
			: undefined,
	);
}
