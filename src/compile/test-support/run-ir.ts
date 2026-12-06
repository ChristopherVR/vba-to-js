// Test helper: instruments, emits, audits and runs hand-built IR functions against a real runtime
// facade, so lowering pieces can be tested before the full compiler exists.
import { DEFAULT_EXEC_LIMITS } from 'vba-interpreter/exec';
import { constStmt, functionStmt } from '../ir/build';
import type { JsFunction, JsStmt } from '../ir/nodes';
import { JsEmitter } from '../emit/emitter';
import { SandboxLoader } from '../load/sandbox';
import { GUARD, RT } from '../lower/internal';
import { LimitInstrumenter } from '../lower/limits';
import { createFacade } from '../rt/facade';
import { RuntimeServices, type RuntimeOptions } from '../rt/runtime';

export interface IrRun {
	readonly source: string;
	readonly services: RuntimeServices;
	readonly lines: string[];
	/** Calls the function (with the guard armed) and returns its result. */
	call(...args: unknown[]): unknown;
}

export function runIr(fn: JsFunction, options: Partial<RuntimeOptions> = {}): IrRun {
	const lines: string[] = [];
	const services = new RuntimeServices({
		limits: DEFAULT_EXEC_LIMITS,
		session: { debug: { print: (t) => lines.push(t) } },
		...options,
	});
	const instrumented = new LimitInstrumenter().instrument(fn);
	const body: JsStmt[] = [
		constStmt(GUARD, { k: 'prop', object: RT, prop: 'guard' }),
		functionStmt(instrumented),
		{ k: 'return', value: instrumented.id },
	];
	const source = new JsEmitter().emitProgram({ body });
	const compiled = new SandboxLoader().load(source, createFacade(services)) as (
		...a: unknown[]
	) => unknown;
	return {
		source,
		services,
		lines,
		call: (...args) => {
			services.guard.begin();
			return compiled(...args);
		},
	};
}
