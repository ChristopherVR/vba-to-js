// `CompiledProgram`: the executor contract's `VbaProgram` over a loaded, compiled program. It
// resolves procedure names and refuses procedures a compile error blocks; `RunScheduler` runs
// them one at a time (the contract's re-entry rule), each on a fresh guard, and maps how each run
// ended to a `VbaRunResult` with the shared outcome mapping.
import {
	completed,
	compileFailure,
	notRun,
	type VbaProcedure,
	type VbaProgramDiagnostic,
	type VbaRunResult,
} from 'vba-interpreter/exec';
import { VbaRuntimeError, type Ref, type Value } from 'vba-interpreter/runtime';
import type { LateArg } from '../rt/adapt';
import type { HostedProgram } from '../rt/host-options';
import type { RegisteredProc } from '../rt/registry';
import type { RuntimeServices } from '../rt/runtime';
import { RunScheduler, type ErrorLocator } from './scheduler';

export type { ErrorLocator } from './scheduler';

/** Why a procedure cannot run: its module's (or a callee module's) first compile error. */
export type BlockingError = (module: string, procedure: string) => VbaProgramDiagnostic | null;

export interface ProgramParts {
	readonly services: RuntimeServices;
	readonly diagnostics: readonly VbaProgramDiagnostic[];
	readonly procedures: readonly VbaProcedure[];
	readonly locate: ErrorLocator;
	readonly blocking: BlockingError;
	readonly projectName: string;
	readonly supportsDebugger: boolean;
}

interface Target {
	readonly proc: RegisteredProc;
	readonly args: readonly LateArg[];
}

export class CompiledProgram implements HostedProgram {
	readonly supportsHostEventContinuation = true;
	readonly supportsDebugger: boolean;
	readonly diagnostics: readonly VbaProgramDiagnostic[];
	private readonly scheduler: RunScheduler;

	constructor(private readonly parts: ProgramParts) {
		this.diagnostics = parts.diagnostics;
		this.supportsDebugger = parts.supportsDebugger;
		this.scheduler = new RunScheduler(parts.services, parts.locate, parts.projectName);
	}

	get isRunning(): boolean {
		return this.scheduler.isRunning;
	}

	procedures(): VbaProcedure[] {
		return [...this.parts.procedures];
	}

	run(name: string, args: readonly Value[] = []): Promise<VbaRunResult> {
		return this.start(() => ({ proc: this.find(name), args }));
	}

	fireEvent(objectName: string, event: string, args: readonly Ref[]): Promise<VbaRunResult> {
		return this.start(() => {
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

	reset(): Promise<void> {
		return this.scheduler.reset();
	}

	dispose(): void {
		this.scheduler.dispose();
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

	/** Resolves the target, refuses it when a compile error blocks it, else schedules its run. */
	private start(target: () => Target | undefined): Promise<VbaRunResult> {
		let t: Target | undefined;
		try {
			t = target();
		} catch (e) {
			if (!(e instanceof VbaRuntimeError)) throw e;
			return Promise.resolve(notRun(e.number, e.description));
		}
		if (!t) return Promise.resolve(completed(undefined, 0));
		const blocked = this.parts.blocking(t.proc.module, t.proc.name);
		if (blocked) return Promise.resolve(compileFailure(blocked));
		const { proc, args } = t;
		return this.scheduler.run(() => proc.late(args, proc.self), proc.sig.returns !== null);
	}
}
