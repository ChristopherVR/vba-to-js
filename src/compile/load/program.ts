// `CompiledProgram`: the executor contract's `VbaProgram` over a loaded, compiled program. It
// resolves procedure names, adapts arguments, starts each run on a fresh guard, serialises runs
// (the contract's re-entry rule), and maps what generated code throws to a `VbaRunResult` with the
// shared outcome mapping.
import {
	completed,
	compileFailure,
	notRun,
	outcomeOf,
	type VbaProcedure,
	type VbaProgram,
	type VbaProgramDiagnostic,
	type VbaRunResult,
	type VbaStackFrame,
} from 'vba-interpreter/exec';
import { escape, VbaAbort, VbaRuntimeError, type Ref, type Value } from 'vba-interpreter/runtime';
import type { LateArg } from '../rt/adapt';
import type { RegisteredProc } from '../rt/registry';
import type { RuntimeServices } from '../rt/runtime';

/** Where the statement running is, when generated code tracked it. */
export type ErrorLocator = () => VbaStackFrame | undefined;

/** Why a procedure cannot run: its module's (or a callee module's) first compile error. */
export type BlockingError = (module: string, procedure: string) => VbaProgramDiagnostic | null;

export interface ProgramParts {
	readonly services: RuntimeServices;
	readonly diagnostics: readonly VbaProgramDiagnostic[];
	readonly procedures: readonly VbaProcedure[];
	readonly locate: ErrorLocator;
	readonly blocking: BlockingError;
	readonly projectName: string;
}

interface Target {
	readonly proc: RegisteredProc;
	readonly args: readonly LateArg[];
}

export class CompiledProgram implements VbaProgram {
	readonly diagnostics: readonly VbaProgramDiagnostic[];
	private disposed = false;
	/** Runs in progress: more than one only when a host re-entered a computing run. */
	private active = 0;
	/** Settles when the run in progress ends; later runs queue on it. */
	private idle: Promise<void> = Promise.resolve();

	constructor(private readonly parts: ProgramParts) {
		this.diagnostics = parts.diagnostics;
	}

	get isRunning(): boolean {
		return this.active > 0;
	}

	procedures(): VbaProcedure[] {
		return [...this.parts.procedures];
	}

	run(name: string, args: readonly Value[] = []): Promise<VbaRunResult> {
		return this.execute(() => ({ proc: this.find(name), args }));
	}

	fireEvent(objectName: string, event: string, args: readonly Ref[]): Promise<VbaRunResult> {
		return this.execute(() => {
			const registry = this.parts.services.registry;
			const doc = registry.documents.get(objectName.toLowerCase());
			if (!doc) return undefined;
			const handler = `${doc.typeName()}_${event}`.toLowerCase();
			const proc = registry.procs.find(
				(p) =>
					p.module.toLowerCase() === objectName.toLowerCase() && p.name.toLowerCase() === handler,
			);
			return proc ? { proc, args } : undefined;
		});
	}

	async reset(): Promise<void> {
		while (this.active > 0) await this.idle;
		this.parts.services.registry.reset();
	}

	dispose(): void {
		this.disposed = true;
		this.parts.services.registry.reset();
	}

	private find(name: string): RegisteredProc {
		const dot = name.lastIndexOf('.');
		const module = dot < 0 ? undefined : name.slice(0, dot).toLowerCase();
		const proc = (dot < 0 ? name : name.slice(dot + 1)).toLowerCase();
		const matches = this.parts.services.registry.procs.filter(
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

	/**
	 * Runs `target`: inside the run in progress when a host calls back while it computes, after it
	 * when that run is waiting on its host, else as a run of its own.
	 */
	private async execute(target: () => Target | undefined): Promise<VbaRunResult> {
		if (this.disposed) return notRun(51, 'The program has been disposed');
		if (this.active > 0 && this.parts.services.guard.computing) return this.invoke(target, true);
		while (this.active > 0) await this.idle;
		let done: () => void = () => undefined;
		this.idle = new Promise((resolve) => {
			done = resolve;
		});
		try {
			return await this.invoke(target, false);
		} finally {
			done();
		}
	}

	private async invoke(target: () => Target | undefined, nested: boolean): Promise<VbaRunResult> {
		const slot = this.parts.services.guard;
		let t: Target | undefined;
		try {
			t = target();
		} catch (e) {
			if (!(e instanceof VbaRuntimeError)) throw e;
			return notRun(e.number, e.description);
		}
		if (!t) return completed(undefined, 0);
		const blocked = this.parts.blocking(t.proc.module, t.proc.name);
		if (blocked) return compileFailure(blocked);
		this.active++;
		try {
			if (!nested) slot.begin();
			const started = t.proc.late(t.args, t.proc.self);
			const value = started instanceof Promise ? await slot.park(started) : started;
			// The host holds what it receives: it never terminates behind the host's back.
			if (t.proc.sig.returns && value) escape(value);
			if (!nested) await this.parts.services.life.drain();
			return completed(t.proc.sig.returns ? value : undefined, slot.g.executed);
		} catch (e) {
			return this.failure(e);
		} finally {
			this.active--;
			if (!nested) slot.end();
		}
	}

	private failure(e: unknown): VbaRunResult {
		if (e instanceof VbaAbort && e.reason === 'end') this.parts.services.registry.reset();
		const at = this.parts.locate();
		return outcomeOf(e, {
			steps: this.parts.services.guard.g.executed,
			projectName: this.parts.projectName,
			stack: at ? [at] : [],
		});
	}
}
