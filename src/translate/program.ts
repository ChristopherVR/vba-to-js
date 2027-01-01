// The translator's entry points: a whole project (so calls, types and ByRef writes across modules
// are known) or one module, each module written as a TypeScript file with a source map and the
// diagnostics of every construct that did not translate exactly.
import { joinedEnds } from '../order/joined-ends';
import { refusedValues } from '../order/refused-values';
import type { BoundModule, BoundProcedure } from 'vba-interpreter/semantic';
import { asyncName, isAwaited } from '../bridge/async';
import { MODULE_METADATA } from '../bridge/names';
import { moduleNameProblem } from '../bridge/vba-names';
import { DiagnosticBag, START, type Diagnostic } from '../front/diagnostics';
import { VbaProject, type VbaModuleInput } from '../front/project';
import { exprStmt, str, type Stmt } from '../ts/ast';
import { UnsafeOutputError } from '../ts/gate';
import { widenNarrowed } from '../ts/narrowing';
import { TsPrinter } from '../ts/printer';
import type { SourceMapV3 } from '../ts/sourcemap';
import { ProgramFacts } from './analysis';
import { ObjectFlow } from './async/flow';
import { WaitTags } from './async/tags';
import { awaitProject, type WrittenModule } from './async/translate';
import { ModuleContext, valueName } from './context';
import { ProgramNames } from './generated';
import { ImportSet } from './imports';
import { ModuleTranslator } from './module';
import {
	hasHostModule,
	resolveOptions,
	type ResolvedOptions,
	type TranslateOptions,
} from './options';
import { TypeMapper } from './types';
import { STANDALONE_HELPERS, standaloneHelpers, type SupportFile } from '../standalone/helpers';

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
function declaredNames(module: BoundModule, modules: readonly string[]): Set<string> {
	const names = [
		module.name,
		// A module called Host keeps its name; the host object is imported under another.
		...(hasHostModule(modules) ? ['host'] : []),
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

/**
 * The modules whose names can be file names and import paths, and a diagnostic for each other one
 * (a bad name, or a second module of the same name): those are not translated.
 */
function acceptModules(
	inputs: readonly VbaModuleInput[],
	reserved: ReadonlySet<string>,
): {
	accepted: VbaModuleInput[];
	rejected: Diagnostic[];
} {
	const accepted: VbaModuleInput[] = [];
	const rejected: Diagnostic[] = [];
	const seen = new Set<string>();
	for (const input of inputs) {
		const lower = input.name.toLowerCase();
		const problem =
			moduleNameProblem(input.name) ??
			(reserved.has(lower)
				? `the file ${lower}.ts is the translation's own (the host object or the helpers)`
				: null) ??
			(seen.has(lower) ? 'another module has the same name' : null);
		if (problem === null) {
			seen.add(lower);
			accepted.push(input);
			continue;
		}
		const bag = new DiagnosticBag(JSON.stringify(input.name));
		bag.error('name', `Module ${JSON.stringify(input.name)} was not translated: ${problem}`, START);
		rejected.push(...bag.items);
	}
	return { accepted, rejected };
}

/**
 * Module names the output's own files take, lower-case: the helpers file and a relative host
 * import (`./host.js`). A module of that name would overwrite it, on a case-insensitive file
 * system whatever its case.
 */
function reservedModuleNames(hostImport: string): ReadonlySet<string> {
	const names = new Set([STANDALONE_HELPERS.toLowerCase()]);
	const host = /^\.\/([^/]+?)(?:\.[cm]?[jt]s)?$/.exec(hostImport)?.[1];
	if (host) names.add(host.toLowerCase());
	return names;
}

/**
 * Prints a module. The printer refuses text that is not safe to write (see `UnsafeOutputError`);
 * the module then becomes a file that says so, with an error diagnostic.
 */
function print(
	statements: readonly Stmt[],
	fileName: string,
	module: BoundModule,
	bag: DiagnosticBag,
): { code: string; map: SourceMapV3 } {
	const source = `${module.name}.${module.kind === 'class' ? 'cls' : module.kind === 'form' ? 'frm' : 'bas'}`;
	try {
		return new TsPrinter().print(statements, fileName, source);
	} catch (e) {
		if (!(e instanceof UnsafeOutputError)) throw e;
		bag.error('name', `The module was not translated: ${e.message}`, START);
		return new TsPrinter().print(
			[{ kind: 'comment', text: ' This module was not translated: see the diagnostics.' }],
			fileName,
			source,
		);
	}
}

/** What a JavaScript caller of a LongLong function uses to read its exact result. */
const EXACT_RESULT = 'exactLongLongResult';

interface WrittenProject {
	readonly programNames: ProgramNames;
	readonly modules: readonly WrittenModule[];
	/** Whether a procedure is an async function. */
	readonly waits: (p: BoundProcedure) => boolean;
}

/**
 * Writes every module as a syntax tree. An asynchronous translation is written with accessors
 * first, and again with methods for the properties that turned out to wait.
 */
function writeModules(
	accepted: readonly VbaModuleInput[],
	resolved: ResolvedOptions,
	methods: ReadonlySet<string> = new Set(),
): WrittenProject {
	const project = new VbaProject(accepted, {
		hostGlobals: resolved.hostGlobals,
		methods,
		...(resolved.constants ? { constants: resolved.constants } : {}),
	});
	const { bound } = project;
	for (const d of refusedValues(bound))
		project.diagnostics(d.module).add('error', 'semantic', d.message, d.span);
	const facts = new ProgramFacts(bound);
	const programNames = new ProgramNames(bound, (n) => valueName(n, resolved.naming), methods);
	const objects = new ObjectFlow(bound, facts);
	const leaves = joinedEnds(bound, (module) => project.source(module));
	const waits = resolved.async ? new WaitTags(bound, objects) : undefined;
	const modules = project.modules.map((module): WrittenModule => {
		const imports = new ImportSet(
			resolved.helpersImport,
			resolved.hostImport,
			resolved.importSuffix,
			declaredNames(
				module,
				accepted.map((m) => m.name),
			),
		);
		const ctx = new ModuleContext(
			project,
			module,
			resolved,
			imports,
			new TypeMapper(bound, module.name, imports, programNames),
			project.diagnostics(module.name),
			project.commentsOf(module),
			facts,
			programNames,
			objects,
			waits,
			leaves,
		);
		return { ctx, body: new ModuleTranslator(ctx).translate() };
	});
	if (!waits) return { programNames, modules, waits: () => false };
	const result = awaitProject(modules, waits, methods);
	if (result.methods.size > methods.size) return writeModules(accepted, resolved, result.methods);
	return {
		programNames,
		modules: modules.map(({ ctx }, i) => ({ ctx, body: result.bodies[i] as Stmt[] })),
		waits: result.waits,
	};
}

/** Translates every module of a VBA project to TypeScript. */
export function translateModules(
	inputs: readonly VbaModuleInput[],
	options: TranslateOptions = {},
): TranslateResult {
	const names = inputs.map((m) => m.name);
	const resolved = resolveOptions(options, names);
	const movedHost = options.hostImport === undefined && hasHostModule(names);
	const { accepted, rejected } = acceptModules(inputs, reservedModuleNames(resolved.hostImport));
	const written = writeModules(accepted, resolved);
	const { programNames } = written;
	const used = new Set<string>();
	const usedTypes = new Set<string>();
	const modules = written.modules.map(({ ctx, body: translated }): TranslatedModule => {
		const body = widenNarrowed(translated);
		const { module, imports, types, bag } = ctx;
		// Variables are reached through accessors. Only hoisted function
		// declarations are read as this object is constructed.
		if (ctx.scopeMembers.size) {
			const first = body.findIndex((s) => s.kind !== 'blank' && s.kind !== 'comment');
			body.splice(
				Math.max(0, first),
				0,
				{ kind: 'moduleScope', name: module.name, members: ctx.scopeMembers },
				{ kind: 'blank' },
			);
		}
		const aliases: Stmt[] = [...types.hostTypes.keys()].sort().map((name) => ({
			kind: 'typeAlias',
			name,
			type: types.hostTypes.get(name) as string,
		}));
		if (movedHost && imports.usesHost)
			bag.add(
				'info',
				'name',
				`The project has a module called Host, so the host object is imported from ${resolved.hostImport}`,
				START,
			);
		for (const name of imports.helperNames()) used.add(name);
		for (const proc of module.perInstance ? [] : module.procedures) {
			const type = proc.result?.type;
			if (
				proc.isPublic &&
				proc.kind === 'Function' &&
				type?.kind === 'scalar' &&
				type.name === 'LongLong'
			)
				used.add(written.waits(proc) ? asyncName(EXACT_RESULT) : EXACT_RESULT);
		}
		for (const name of imports.helperTypeNames()) usedTypes.add(name);
		for (const name of [...types.fixedStringAliases].sort())
			aliases.push({ kind: 'typeAlias', name, type: 'string', exported: true });
		const head = [...imports.declarations(), ...aliases];
		const statements: Stmt[] = head.length > 0 ? [...head, { kind: 'blank' }, ...body] : body;
		const base = module.ast.members.find((m) => m.kind === 'OptionBase');
		const compare = module.ast.members.find((m) => m.kind === 'OptionCompare');
		const nameAttribute = module.ast.members.find(
			(m) => m.kind === 'AttributeStatement' && m.name.toLowerCase() === 'vb_name',
		);
		// Identify generated interface names and class files whose module-level
		// Const declarations would otherwise look like a separate standard module.
		if (
			module.basic ||
			ctx.isForm ||
			module.kind === 'document' ||
			(ctx.isClass &&
				(module.consts.length > 0 ||
					module.ast.members.some((m) => m.kind === 'DeclareStatement'))) ||
			ctx.scopeMembers.size ||
			nameAttribute ||
			base ||
			compare ||
			programNames.usesQualifiedMembers(module) ||
			// Tells `await` the translator wrote from hand-written asynchronous code.
			module.procedures.some(written.waits) ||
			imports.helperNames().some(isAwaited)
		) {
			const value = nameAttribute?.kind === 'AttributeStatement' ? nameAttribute.values[0] : null;
			const markerName =
				value?.kind === 'StringLiteral' && !moduleNameProblem(value.value)
					? value.value
					: module.name;
			const { kind } = module;
			const dialect = module.basic ? (module.ast.basicCompatible ? ':compatible' : ':basic') : '';
			statements.unshift(
				exprStmt(
					str(
						`${MODULE_METADATA}${markerName}:${kind}:${base?.base ?? '-'}:${compare?.mode ?? '-'}${dialect}`,
					),
				),
			);
		}
		const fileName = `${module.name}.ts`;
		const printed = print(statements, fileName, module, bag);
		return {
			name: module.name,
			fileName,
			code: printed.code,
			map: resolved.sourceMap ? printed.map : null,
			diagnostics: bag.items,
		};
	});
	const support = resolved.standalone ? standaloneHelpers(used, usedTypes) : [];
	return {
		modules,
		support,
		diagnostics: [...rejected, ...modules.flatMap((m) => m.diagnostics)],
	};
}

/**
 * Translates one module on its own (calls to other modules are then unresolved), with the
 * support files it needs (see {@link TranslateResult.support}). When the module cannot be
 * translated (its name is not a VBA identifier), `fileName` and `code` are empty and the
 * diagnostics say why.
 */
export function translateModule(
	input: VbaModuleInput,
	options: TranslateOptions = {},
): TranslatedModule & Pick<TranslateResult, 'support'> {
	const result = translateModules([input], options);
	const module = result.modules[0] ?? {
		name: input.name,
		fileName: '',
		code: '',
		map: null,
		diagnostics: result.diagnostics,
	};
	return { ...module, support: result.support };
}
