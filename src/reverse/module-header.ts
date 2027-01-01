// The start of a module: what its imports say names mean (the helpers module is VBA's library,
// `./host` the host object, `./Other` another module), and the export header VBA needs when the
// file keeps none.
import type * as B from '@babel/types';
import { PRAGMA } from '../bridge/names';
import { moduleNameProblem } from '../bridge/vba-names';
import type { ModuleContext } from './context';
import { refusedModule } from './node-modules/refusal';
import { isHelpersSource } from './program-info';

/** The module name a relative import names (`./ModB` is `ModB`). */
const moduleOf = (source: string): string => source.replace(/^.*\//, '').replace(/\.[jt]s$/, '');

const COUNTING_CELLS = new Map([
	['objectRef', 'ref'],
	['objectRefCopy', 'refCopy'],
]);

/** The exported name an import names (`default` for a default import, null for a namespace). */
function importedName(sp: B.ImportDeclaration['specifiers'][number]): string | null {
	if (sp.type === 'ImportNamespaceSpecifier') return null;
	if (sp.type !== 'ImportSpecifier') return 'default';
	return sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value;
}

/**
 * Whether an import is of the host object: from `./vba-host`, or from `./host` unless that is a
 * module of the project (`host.bas`). A hand-written `host.ts` among the files is the host's.
 */
function isHostImport(ctx: ModuleContext, source: string, name: string | null): boolean {
	const file = /(?:^|\/)(vba-)?host(?:\.[jt]s)?$/.exec(source);
	if (!file || file[1]) return !!file;
	const module = ctx.program.modules.get('host');
	return !module || (module.handwritten && (name === 'host' || name === 'default'));
}

/** Reads what the imports say each name means into the module context. */
export function readImports(ctx: ModuleContext, body: readonly B.Statement[]): void {
	for (const s of body) {
		if (s.type !== 'ImportDeclaration') continue;
		const source = s.source.value;
		for (const sp of s.specifiers) {
			const local = sp.local.name;
			if (isHelpersSource(source, ctx.options.helpersModule)) {
				const name = sp.type === 'ImportSpecifier' ? (importedName(sp) ?? local) : local;
				if (!/^[A-Za-z_$][\w$]*$/.test(name)) {
					ctx.unsupported(s, 'A helper import must have a VBA-compatible name');
					continue;
				}
				// A cell that counts the objects it holds is a cell all the same.
				ctx.helpers.set(local, COUNTING_CELLS.get(name) ?? name);
			} else if (isHostImport(ctx, source, importedName(sp))) ctx.hosts.add(local);
			else if (source.startsWith('.')) {
				const module = moduleOf(source);
				if (moduleNameProblem(module)) {
					ctx.unsupported(s, 'A relative import must name a VBA module');
					continue;
				}
				if (sp.type === 'ImportNamespaceSpecifier') ctx.namespaces.set(local, module);
				else ctx.imported.set(local, { module, name: importedName(sp) ?? 'default' });
			} else ctx.unsupported(s, refusedModule(source));
		}
	}
}

/** The export header VBA needs when the file has no `Attribute VB_Name` pragma. */
export function writeHeader(ctx: ModuleContext): void {
	if (ctx.basic) {
		ctx.writer.line('Option VBASupport 0');
		if (ctx.compatible) ctx.writer.line('Option Compatible');
		return;
	}
	const comments = ctx.info.source.comments;
	if (comments.some((c) => new RegExp(`^ ?${PRAGMA} Attribute VB_Name`, 'i').test(c.value))) return;
	const w = ctx.writer;
	const { isDocument } = ctx;
	if (isDocument || (ctx.isClass && !ctx.isForm)) {
		w.line('VERSION 1.0 CLASS');
		w.line('BEGIN');
		w.line("  MultiUse = -1  'True");
		w.line('END');
	}
	w.line(`Attribute VB_Name = "${ctx.info.name}"`);
	if (isDocument || ctx.isClass) {
		for (const a of [
			'VB_GlobalNameSpace = False',
			'VB_Creatable = False',
			`VB_PredeclaredId = ${isDocument || ctx.isForm ? 'True' : 'False'}`,
			`VB_Exposed = ${isDocument ? 'True' : 'False'}`,
		])
			w.line(`Attribute ${a}`);
	}
}
