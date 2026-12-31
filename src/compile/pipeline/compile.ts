// The pipeline: VBA source -> bound program (vba-interpreter/semantic) -> JavaScript IR (lower)
// -> JavaScript text (emit) -> audited, sandboxed function (load) -> `CompiledProgram`, the
// executor contract's `VbaProgram`. `compileToSource` stops after the text.
import {
	CompileGate,
	normalizeDocumentObjects,
	type VbaProcedure,
	type VbaProgramDiagnostic,
	type VbaProgramOptions,
} from 'vba-interpreter/exec';
import { listProcedures } from 'vba-interpreter/lang';
import { bindProgram, type BoundProgram } from 'vba-interpreter/semantic';
import { findDeclare } from '../abi/declare-key';
import { JsEmitter } from '../emit/emitter';
import { SandboxLoader } from '../load/sandbox';
import { Compiler, type LoweredProgram } from '../lower/compiler';
import type { LineEntry } from '../abi/line-table';
import type { ProgramDebugger } from '../rt/debugger/index';
import { DataStructs } from '../rt/data-structs';
import type { HostedProgram, HostOptions } from '../rt/host-options';
import { instantiate } from '../run/instantiate';
import { procedureKey, type PreparedProgram } from '../run/prepared';
import { debuggerOf } from './debug';

/**
 * What `compileProgram` and `compileToSource` accept: every option of the executor contract
 * (modules, host objects, session, limits, cancellation), plus the compiler's own.
 */
export interface CompileOptions extends VbaProgramOptions, HostOptions {
	/**
	 * Track the line of each statement so run errors report `module` and `line` (default true).
	 * Off saves a property store per statement.
	 */
	readonly lineInfo?: boolean;
	/**
	 * Procedures that loop or recurse yield to the event loop every `yieldMillis`, so a timer or a
	 * Stop button on the same thread runs (and can abort `signal`) while a macro computes. Such
	 * procedures become asynchronous, which makes calls to them slower. Default: when `signal` is
	 * given.
	 */
	readonly yields?: boolean;
	/**
	 * Pauses, steps and inspects the program's runs (`compileProgram` only). The program is then
	 * compiled as a debug build: every statement checks for a pause and every procedure is
	 * asynchronous, so it runs slower. Without it the code is the same as ever.
	 */
	readonly debugger?: ProgramDebugger;
}

/** What `compileToSource` returns: the generated program and what the compiler found. */
export interface CompiledSource {
	/** The JavaScript body: it expects the runtime facade as `$` (see `SandboxLoader`). */
	readonly source: string;
	/** Problems found while binding and compiling, as `VbaProgram.diagnostics` reports them. */
	readonly diagnostics: readonly VbaProgramDiagnostic[];
	/** Line table: `$c.ln` indexes it. */
	readonly lines: readonly LineEntry[];
	/** The procedures of every module, with `canRun` false where a compile error blocks them. */
	readonly procedures: readonly VbaProcedure[];
}

const NO_SPAN = {
	start: { offset: 0, line: 1, column: 1 },
	end: { offset: 0, line: 1, column: 1 },
};

/** The document modules that load as UserForms on first use, by lower-case name. */
function lazyForms(options: CompileOptions): ReadonlySet<string> {
	const objects = normalizeDocumentObjects(options.documentObjects ?? {});
	const selected = new Set((options.lazyUserForms ?? []).map((name) => name.toLowerCase()));
	return new Set(
		options.modules
			.filter((m) => m.kind === 'document')
			.map((m) => m.name.toLowerCase())
			.filter((name) => selected.has(name) && objects.has(name)),
	);
}

function bind(options: CompileOptions, lazy: ReadonlySet<string>): BoundProgram {
	return bindProgram(options.modules, {
		projectName: options.session?.projectName ?? 'VBAProject',
		userForms: lazy.size > 0 || options.modules.some((m) => m.kind === 'form'),
		formObjects: options.createUserForm !== undefined,
		dataStructs: new DataStructs(options.dataStructs, options.maxDataStructs).names(),
		...(options.constants ? { constants: options.constants } : {}),
		globals: [
			...Object.keys(options.globals ?? {}),
			...(options.modules.some((m) => m.kind === 'form') ? ['UserForms'] : []),
		],
		globalObject: options.globalObject !== undefined,
		documentObjects: Object.keys(options.documentObjects ?? {}),
		declares: (lib, entry) =>
			findDeclare(options.session?.platform?.declares, lib, entry) !== undefined,
	});
}

/** The compile error that keeps a procedure (by module and name) from running, if any. */
function blockingOf(
	bound: BoundProgram,
	gate: CompileGate,
	module: string,
	procedure: string,
): VbaProgramDiagnostic | null {
	const m = bound.module(module);
	if (!m) return null;
	const p = m.procedures.find((x) => x.name.toLowerCase() === procedure.toLowerCase());
	return p ? gate.blocking(p) : gate.moduleError(m);
}

function procedures(bound: BoundProgram, gate: CompileGate): VbaProcedure[] {
	return bound.modules.flatMap((m) =>
		listProcedures(m.ast, { moduleKind: m.kind, moduleName: m.name }).map((p) => ({
			...p,
			module: m.name,
			moduleKind: m.kind,
			canRun: blockingOf(bound, gate, m.name, p.name) === null,
		})),
	);
}

function lower(options: CompileOptions): {
	bound: BoundProgram;
	lowered: LoweredProgram;
	diagnostics: VbaProgramDiagnostic[];
} {
	const lazy = lazyForms(options);
	const bound = bind(options, lazy);
	const diagnostics: VbaProgramDiagnostic[] = bound.diagnostics.map((d) => ({
		code: d.code,
		message: d.message,
		severity: d.severity,
		span: d.span,
		module: d.module,
	}));
	const sources = new Map(options.modules.map((m) => [m.name.toLowerCase(), m.source]));
	const lowered = new Compiler({
		sourceOf: (module) => sources.get(module.toLowerCase()) ?? '',
		lineInfo: options.lineInfo ?? true,
		lazyForms: lazy,
		hostEvents: options.takeHostEvents !== undefined,
		formObjects: options.createUserForm !== undefined,
		yields: options.yields ?? options.signal !== undefined,
		debug: options.debugger !== undefined,
	}).compile(bound);
	for (const d of lowered.diagnostics) {
		diagnostics.push({
			code: 'compile',
			message: d.message,
			severity: 'error',
			span: d.span ?? NO_SPAN,
			module: d.module,
		});
	}
	return { bound, lowered, diagnostics };
}

function header(options: VbaProgramOptions): string[] {
	return [
		'Generated by vba-to-js. Evaluate only through SandboxLoader: the body expects the',
		'frozen runtime facade as its single parameter `$` and references nothing else.',
		`Modules: ${options.modules.map((m) => `${m.name} (${m.kind})`).join(', ')}`,
	];
}

/** Compiles VBA modules to JavaScript text (for display, or to run elsewhere with the runtime). */
export function compileToSource(options: CompileOptions): CompiledSource {
	const { bound, lowered, diagnostics } = lower(options);
	const source = new JsEmitter().emitProgram(lowered.program, header(options));
	const gate = new CompileGate(bound, diagnostics);
	return { source, diagnostics, lines: lowered.lines, procedures: procedures(bound, gate) };
}

/**
 * The run-time data of a compiled program (see `PreparedProgram`) and a function that emits its
 * body (which can still fail, as a whole, while it is written).
 */
export function prepare(
	options: CompileOptions,
	headerLines: readonly string[] = header(options),
): { prepared: PreparedProgram; emit: () => string; bound: BoundProgram; lowered: LoweredProgram } {
	const { bound, lowered, diagnostics } = lower(options);
	const emit = (): string => new JsEmitter().emitProgram(lowered.program, headerLines);
	const gate = new CompileGate(bound, diagnostics);
	const moduleErrors: Record<string, VbaProgramDiagnostic> = {};
	const blocking: Record<string, VbaProgramDiagnostic | null> = {};
	for (const m of bound.modules) {
		const d = gate.moduleError(m);
		if (d) moduleErrors[m.name.toLowerCase()] = d;
		for (const p of m.procedures) blocking[procedureKey(m.name, p.name)] = gate.blocking(p);
	}
	const prepared: PreparedProgram = {
		diagnostics,
		lines: lowered.lines,
		procedures: procedures(bound, gate),
		lifetimes: lowered.lifetimes,
		moduleErrors,
		blocking,
	};
	return { prepared, emit, bound, lowered };
}

/** Compiles VBA modules into a runnable program (the shared executor contract). */
export function compileProgram(options: CompileOptions): HostedProgram {
	const { prepared, emit, bound, lowered } = prepare(options);
	let facade: Readonly<Record<string, unknown>> = Object.freeze({});
	const load = (f: Readonly<Record<string, unknown>>): void => {
		facade = f;
		new SandboxLoader().load(emit(), f);
	};
	const debug =
		options.debugger && lowered.debug
			? debuggerOf(options.debugger, bound, lowered.debug, () => facade)
			: null;
	return instantiate(prepared, load, options, options.modules[0]?.name ?? '', debug);
}
