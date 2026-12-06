// The start of a module: what its imports say names mean (the helpers module is VBA's library,
// `./host` the host object, `./Other` another module), and the export header VBA needs when the
// file keeps none.
import type * as B from '@babel/types';
import { PRAGMA } from '../bridge/names';
import type { ModuleContext } from './context';
import { isHelpersSource } from './program-info';

/** The module name a relative import names (`./ModB` is `ModB`). */
const moduleOf = (source: string): string => source.replace(/^.*\//, '').replace(/\.[jt]s$/, '');

/** Reads what the imports say each name means into the module context. */
export function readImports(ctx: ModuleContext, body: readonly B.Statement[]): void {
	for (const s of body) {
		if (s.type !== 'ImportDeclaration') continue;
		const source = s.source.value;
		for (const sp of s.specifiers) {
			const local = sp.local.name;
			if (isHelpersSource(source, ctx.options.helpersModule))
				ctx.helpers.set(
					local,
					sp.type === 'ImportSpecifier'
						? sp.imported.type === 'Identifier'
							? sp.imported.name
							: sp.imported.value
						: local,
				);
			else if (/(^|\/)host(\.[jt]s)?$/.test(source)) ctx.hosts.add(local);
			else if (source.startsWith('.')) {
				if (sp.type === 'ImportNamespaceSpecifier') ctx.namespaces.set(local, moduleOf(source));
				else {
					const imported =
						sp.type === 'ImportSpecifier'
							? sp.imported.type === 'Identifier'
								? sp.imported.name
								: sp.imported.value
							: 'default';
					ctx.imported.set(local, { module: moduleOf(source), name: imported });
				}
			} else ctx.unsupported(s, `Imports from ${source} have no VBA equivalent`);
		}
	}
}

/** The export header VBA needs when the file has no `Attribute VB_Name` pragma. */
export function writeHeader(ctx: ModuleContext): void {
	const comments = ctx.info.source.comments;
	if (comments.some((c) => new RegExp(`^ ?${PRAGMA} Attribute VB_Name`, 'i').test(c.value))) return;
	const w = ctx.writer;
	if (ctx.isClass) {
		w.line('VERSION 1.0 CLASS');
		w.line('BEGIN');
		w.line("  MultiUse = -1  'True");
		w.line('END');
	}
	w.line(`Attribute VB_Name = "${ctx.info.name}"`);
	if (ctx.isClass) {
		for (const a of [
			'VB_GlobalNameSpace = False',
			'VB_Creatable = False',
			'VB_PredeclaredId = False',
			'VB_Exposed = False',
		])
			w.line(`Attribute ${a}`);
	}
}
