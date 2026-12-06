// `CompiledProgram`: the executor contract's `VbaProgram` over a loaded, compiled program. It
// resolves procedure names, adapts arguments, arms the execution guard, maps what generated code
// throws to a `VbaRunResult`, and resets module state on `End`.
import type {
	VbaProcedure,
	VbaProgram,
	VbaProgramDiagnostic,
	VbaRunError,
	VbaRunResult,
} from 'vba-interpreter/exec';
import {
	toVbaError,
	VbaAbort,
	VbaRuntimeError,
	type Ref,
	type Value,
} from 'vba-interpreter/runtime';
import type { LateArg } from '../rt/adapt';
import { StopRequest } from '../rt/errors';
import type { RegisteredProc } from '../rt/registry';
import type { RuntimeServices } from '../rt/runtime';

/** Where an error was raised, when generated code tracked it. */
export type ErrorLocator = () => { module: string; line: number } | undefined;

export class CompiledProgram implements VbaProgram {
	private disposed = false;
	/** Runs in progress (an event fired by a host during a macro nests inside it). */
	private active = 0;

	constructor(
		private readonly services: RuntimeServices,
		readonly diagnostics: readonly VbaProgramDiagnostic[],
		private readonly procs: readonly VbaProcedure[],
		private readonly locate: ErrorLocator = () => undefined,
	) {}

	procedures(): VbaProcedure[] {
		return [...this.procs];
	}

	run(name: string, args: readonly Value[] = []): Promise<VbaRunResult> {
		return this.execute(() => {
			const proc = this.find(name);
			return { proc, args };
		});
	}

	fireEvent(objectName: string, event: string, args: readonly Ref[]): Promise<VbaRunResult> {
		return this.execute(() => {
			const doc = this.services.registry.documents.get(objectName.toLowerCase());
			if (!doc) return undefined;
			const handler = `${doc.typeName()}_${event}`.toLowerCase();
			const proc = this.services.registry.procs.find(
				(p) =>
					p.module.toLowerCase() === objectName.toLowerCase() && p.name.toLowerCase() === handler,
			);
			return proc ? { proc, args } : undefined;
		});
	}

	dispose(): void {
		this.disposed = true;
	}

	private compileError(): VbaRunError | undefined {
		const first = this.diagnostics.find((d) => d.severity === 'error');
		if (!first) return undefined;
		return {
			number: 0,
			description: `Compile error: ${first.message}`,
			module: first.module,
			line: first.span.start.line,
		};
	}

	private find(name: string): RegisteredProc {
		const dot = name.lastIndexOf('.');
		const module = dot < 0 ? undefined : name.slice(0, dot).toLowerCase();
		const proc = (dot < 0 ? name : name.slice(dot + 1)).toLowerCase();
		const matches = this.services.registry.procs.filter(
			(p) =>
				p.name.toLowerCase() === proc &&
				(module === undefined || p.module.toLowerCase() === module) &&
				(p.kind === 'call' || p.kind === 'get'),
		);
		if (matches.length !== 1) {
			throw new VbaRuntimeError(
				matches.length === 0 ? 35 : 5,
				matches.length === 0
					? `Sub or Function not defined: ${name}`
					: `Ambiguous name detected: ${name}`,
			);
		}
		return matches[0] as RegisteredProc;
	}

	private async execute(
		target: () => { proc: RegisteredProc; args: readonly LateArg[] } | undefined,
	): Promise<VbaRunResult> {
		if (this.disposed) {
			return { ok: false, error: { number: 51, description: 'The program has been disposed' } };
		}
		const compileError = this.compileError();
		if (compileError) return { ok: false, error: compileError };
		const guard = this.services.guard;
		if (this.active === 0) {
			try {
				guard.begin();
			} catch (e) {
				return this.failure(e);
			}
		}
		this.active++;
		try {
			const t = target();
			if (!t) return { ok: true, steps: guard.n };
			const started = t.proc.late(t.args, t.proc.self);
			const value = await (started instanceof Promise ? guard.wait(started) : started);
			return t.proc.sig.returns
				? { ok: true, value, steps: guard.n }
				: { ok: true, steps: guard.n };
		} catch (e) {
			return this.failure(e);
		} finally {
			this.active--;
			if (this.active === 0) guard.end();
		}
	}

	private failure(e: unknown): VbaRunResult {
		const steps = this.services.guard.n;
		if (e instanceof StopRequest) return { ok: true, aborted: 'stop', steps };
		const error = toVbaError(e);
		if (error instanceof VbaAbort) {
			if (error.reason === 'end') {
				this.services.registry.reset();
				return { ok: true, aborted: 'end', steps };
			}
			// A broken executor contract (an asynchronous host reached a synchronous path): error 51.
			if (error.reason === 'internal') {
				return { ok: false, error: { number: 51, description: error.message }, steps };
			}
			return {
				ok: false,
				aborted: error.reason,
				error: { number: error.reason === 'cancel' ? 18 : 7, description: error.message },
				steps,
			};
		}
		const at = this.locate();
		return {
			ok: false,
			error: {
				number: error.number,
				description: error.description,
				...(error.source ? { source: error.source } : {}),
				...(at ? { module: at.module, line: at.line } : {}),
			},
			steps,
		};
	}
}
