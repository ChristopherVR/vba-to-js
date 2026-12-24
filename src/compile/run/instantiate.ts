// Builds a runnable program from a prepared program and its generated body: the runtime services
// (limits, cancellation, the session), the frozen facade the body receives as `$`, and the
// executor contract's `VbaProgram` over them. A failure while the body loads (its module
// initialisers) is reported as a diagnostic and stops every procedure, as in VBA.
import {
	DEFAULT_EXEC_LIMITS,
	type VbaExecLimits,
	type VbaProgramDiagnostic,
	type VbaProgramOptions,
	type VbaStackFrame,
} from 'vba-interpreter/exec';
import { toVbaError } from 'vba-interpreter/runtime';
import { CompiledProgram } from '../load/program';
import { createFacade } from '../rt/facade';
import type { HostedProgram, HostOptions } from '../rt/host-options';
import type { DebugHooks } from '../rt/debug-hooks';
import { RuntimeServices } from '../rt/runtime';
import { procedureKey, type PreparedProgram } from './prepared';

/** How a compiled program runs: the executor options that are not the source. */
export type { HostedProgram, HostEvent, HostOptions } from '../rt/host-options';

export interface RunOptions extends Omit<VbaProgramOptions, 'modules' | 'constants'>, HostOptions {}

/** Evaluates the generated body with the runtime facade. */
export type BodyLoader = (facade: Readonly<Record<string, unknown>>) => void;

/** Makes the debugger of a debug build over its runtime services. */
export type DebuggerFactory = (services: RuntimeServices) => DebugHooks;

const NO_SPAN = {
	start: { offset: 0, line: 1, column: 1 },
	end: { offset: 0, line: 1, column: 1 },
};

function hostOptions(o: HostOptions): HostOptions {
	return {
		...(o.unloadUserForm ? { unloadUserForm: o.unloadUserForm } : {}),
		...(o.createUserForm ? { createUserForm: o.createUserForm } : {}),
		...(o.dataStructs ? { dataStructs: o.dataStructs } : {}),
		...(o.maxDataStructs !== undefined ? { maxDataStructs: o.maxDataStructs } : {}),
		...(o.maxObjects !== undefined ? { maxObjects: o.maxObjects } : {}),
		...(o.takeHostEvents ? { takeHostEvents: o.takeHostEvents } : {}),
	};
}

/**
 * Loads `prepared`'s body with `load` and returns the program. `debug` is null when the program
 * could have been compiled with a debugger but was not, undefined where there is no compiler.
 */
export function instantiate(
	prepared: PreparedProgram,
	load: BodyLoader,
	options: RunOptions = {},
	firstModule = '',
	debug?: DebuggerFactory | null,
): HostedProgram {
	const limits: VbaExecLimits = { ...DEFAULT_EXEC_LIMITS, ...options.limits };
	const services = new RuntimeServices({
		session: { ...options.session, limits },
		limits,
		cancel: {
			signal: options.signal,
			isCancelled: options.isCancelled,
			yieldMillis: options.yieldMillis ?? 100,
		},
		...(options.globals ? { globals: options.globals } : {}),
		...(options.globalObject ? { globalObject: options.globalObject } : {}),
		...(options.documentObjects ? { documentObjects: options.documentObjects } : {}),
		lifetimes: prepared.lifetimes,
		...hostOptions(options),
	});
	if (debug) services.debugger = debug(services);
	const lines = prepared.lines;
	const locate = (line: number): VbaStackFrame | undefined => {
		const at = lines[line];
		return at && { module: at.module, procedure: at.procedure, line: at.line, column: at.column };
	};
	const diagnostics = [...prepared.diagnostics];
	// Modules with compile errors were emitted as stubs, so the program loads and every other
	// procedure runs; only a failure of the whole body (its initialisers) stops it all.
	let loadError: VbaProgramDiagnostic | null = null;
	try {
		services.guard.begin(false);
		load(createFacade(services));
	} catch (e) {
		const err = toVbaError(e);
		const at = locate(services.guard.ln);
		loadError = {
			code: 'compile',
			message: `Module initialisation failed: ${'description' in err ? err.description : err.message}`,
			severity: 'error',
			span: at
				? {
						start: { offset: 0, line: at.line, column: at.column },
						end: { offset: 0, line: at.line, column: at.column },
					}
				: NO_SPAN,
			module: at?.module ?? firstModule,
		};
		diagnostics.push(loadError);
	} finally {
		services.guard.end();
	}
	for (const [module, d] of Object.entries(prepared.moduleErrors)) {
		services.compileErrors.set(module, d);
	}
	const blocking = (module: string, procedure: string): VbaProgramDiagnostic | null => {
		if (loadError) return loadError;
		const key = procedureKey(module, procedure);
		if (key in prepared.blocking) return prepared.blocking[key] ?? null;
		return prepared.moduleErrors[module.toLowerCase()] ?? null;
	};
	services.events.blocking = blocking;
	return new CompiledProgram({
		services,
		diagnostics,
		procedures: prepared.procedures.map((p) => (loadError ? { ...p, canRun: false } : p)),
		locate,
		blocking,
		supportsDebugger: debug !== undefined,
		projectName: options.session?.projectName ?? 'VBAProject',
	});
}
