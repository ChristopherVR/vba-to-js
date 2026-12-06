// The translator's entry points: a whole project (so calls, types and ByRef writes across modules
// are known) or one module, each module written as a TypeScript file with a source map and the
// diagnostics of every construct that did not translate exactly.
import type { BoundModule } from 'vba-interpreter/semantic';
import type { Diagnostic } from '../front/diagnostics';
import { VbaProject, type VbaModuleInput } from '../front/project';
import type { Stmt } from '../ts/ast';
import { TsPrinter } from '../ts/printer';
import type { SourceMapV3 } from '../ts/sourcemap';
import { ProgramFacts } from './analysis';
import { ModuleContext } from './context';
import { ImportSet } from './imports';
import { ModuleTranslator } from './module';
import { resolveOptions, type TranslateOptions } from './options';
import { TypeMapper } from './types';
import { standaloneHelpers, type SupportFile } from '../standalone/helpers';

/** One translated module. */
export interface TranslatedModule {
	/** The VBA module name. */
	readonly name: string;
	/** The TypeScript file name (`Module1.ts`). */
	readonly fileName: string;
	/** The TypeScript source. */
	readonly code: string;
	/** The source map from the TypeScript back to the VBA (null when `sourceMap` is false). */
	readonly map: SourceMapV3 | null;
	/** What did not translate exactly, with the VBA span. */
	readonly diagnostics: readonly Diagnostic[];
}

/** The result of translating a project. */
export interface TranslateResult {
	readonly modules: readonly TranslatedModule[];
	/**
	 * Files to write next to the modules: `vba-helpers.js` and `vba-helpers.d.ts` when standalone
	 * (see `TranslateOptions.helpers`), none otherwise.
	 */
	readonly support: readonly SupportFile[];
	/** Every module's diagnostics, in module order. */
	readonly diagnostics: readonly Diagnostic[];
}

/** The names a module declares at its top level, which helpers imports must not shadow. */
function declaredNames(module: BoundModule): Set<string> {
	const names = [
		module.name,
		...module.variables.map((v) => v.name),
		...module.consts.map((c) => c.name),
		...module.enums.map((e) => e.name),
		...module.udts.flatMap((u) => [u.name, `new${u.name}`]),
		...module.declares.map((d) => d.name),
		...[...module.groups.values()].map((g) => g.name),
		// Locals and parameters shadow imports too.
		...module.procedures.flatMap((p) =>
			[...p.params, ...p.locals, ...p.statics, ...p.consts].map((s) => s.name),
		),
	];
	return new Set(names.map((n) => n.toLowerCase()));
}

/** Translates every module of a VBA project to TypeScript. */
export function translateModules(
	inputs: readonly VbaModuleInput[],
	options: TranslateOptions = {},
): TranslateResult {
	const resolved = resolveOptions(options);
	const project = new VbaProject(inputs, {
		hostGlobals: resolved.hostGlobals,
		...(resolved.constants ? { constants: resolved.constants } : {}),
	});
	const facts = new ProgramFacts(project.bound);
	const used = new Set<string>();
	const modules = project.modules.map((module): TranslatedModule => {
		const imports = new ImportSet(
			resolved.helpersImport,
			resolved.hostImport,
			resolved.importSuffix,
			declaredNames(module),
		);
		const types = new TypeMapper(project.bound, module.name, imports);
		const bag = project.diagnostics(module.name);
		const ctx = new ModuleContext(
			project,
			module,
			resolved,
			imports,
			types,
			bag,
			project.commentsOf(module),
			facts,
		);
		const body = new ModuleTranslator(ctx).translate();
		const aliases: Stmt[] = [...types.hostTypes].sort().map((name) => ({
			kind: 'typeAlias',
			name,
			type: imports.type('VbObject'),
		}));
		for (const name of imports.helperNames()) used.add(name);
		const head = [...imports.declarations(), ...aliases];
		const statements: Stmt[] = head.length > 0 ? [...head, { kind: 'blank' }, ...body] : body;
		const fileName = `${module.name}.ts`;
		const printed = new TsPrinter().print(
			statements,
			fileName,
			`${module.name}.${module.kind === 'class' ? 'cls' : 'bas'}`,
		);
		return {
			name: module.name,
			fileName,
			code: printed.code,
			map: resolved.sourceMap ? printed.map : null,
			diagnostics: bag.items,
		};
	});
	const support = resolved.standalone ? standaloneHelpers(used) : [];
	return { modules, support, diagnostics: modules.flatMap((m) => m.diagnostics) };
}

/**
 * Translates one module on its own (calls to other modules are then unresolved), with the
 * support files it needs (see {@link TranslateResult.support}).
 */
export function translateModule(
	input: VbaModuleInput,
	options: TranslateOptions = {},
): TranslatedModule & Pick<TranslateResult, 'support'> {
	const result = translateModules([input], options);
	return { ...(result.modules[0] as TranslatedModule), support: result.support };
}
