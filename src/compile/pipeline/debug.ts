// The debugger of `compileProgram`: joins the runtime's debugger to the compiler, which it needs
// for watches. A watch goes the same way as the program: bound by the semantic layer in the paused
// procedure's scope, lowered, emitted, audited and evaluated by `SandboxLoader`.
import { VbaCompileError } from 'vba-interpreter/exec';
import { bindWatch, type BoundProgram } from 'vba-interpreter/semantic';
import { JsEmitter } from '../emit/emitter';
import { SandboxLoader } from '../load/sandbox';
import type { LoweredProgram } from '../lower/compiler';
import { LowerError } from '../lower/errors';
import {
	DebugSession,
	type CompiledWatch,
	type CompileWatch,
	type ProgramDebugger,
} from '../rt/debugger/index';
import type { DebuggerFactory } from '../run/instantiate';

export type {
	DebugBreakpoint,
	DebugCommand,
	DebugFrame,
	DebugInspector,
	DebugLocal,
	DebugMember,
	DebugPause,
	DebugResult,
	DebugRunSettings,
	DebugValue,
	ProgramDebugger,
} from '../rt/debugger/index';

/** The watches of one program, each compiled when it is asked for. */
export function watchCompiler(
	bound: BoundProgram,
	watches: NonNullable<LoweredProgram['debug']>['watches'],
	facade: () => Readonly<Record<string, unknown>>,
): CompileWatch {
	return (procedure, line, text, kind) => {
		const watch = bindWatch(bound, watches.scope(procedure).ctx.proc, text, kind, line);
		if ('error' in watch) return watch.error;
		try {
			const { program, args } = watches.lower(procedure, watch.statement, kind);
			const source = new JsEmitter().emitProgram(program, []);
			return { args, run: new SandboxLoader().load(source, facade()) as CompiledWatch['run'] };
		} catch (e) {
			if (e instanceof LowerError) return e.message;
			if (e instanceof VbaCompileError) return e.diagnostic.message;
			throw e;
		} finally {
			watch.release();
		}
	};
}

/** What `instantiate` makes the program's debugger with. */
export function debuggerOf(
	host: ProgramDebugger,
	bound: BoundProgram,
	debug: NonNullable<LoweredProgram['debug']>,
	facade: () => Readonly<Record<string, unknown>>,
): DebuggerFactory {
	const compile = watchCompiler(bound, debug.watches, facade);
	return (services) => new DebugSession(host, debug.table, services, compile);
}
