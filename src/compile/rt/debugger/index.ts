// The debugger of a compiled program: its options, and the run being debugged. The pipeline makes
// one for `compileProgram({ debugger })` and gives it the program's runtime services.
import type { MaybePromise, Ref } from 'vba-interpreter/runtime';
import type { DebugProcedure, DebugTable } from '../../abi/debug-table';
import type { DebugFrameHook, DebugHooks } from '../debug-hooks';
import type { RuntimeServices } from '../runtime';
import type { Adapter } from '../adapt';
import { argument } from './arguments';
import { ActiveFrame, IDLE } from './frame';
import { RunDebugger, type DebugContext } from './run';
import { DebugSettings } from './settings';
import type { ProgramDebugger } from './types';
import { ValueReader } from './values';
import { WatchRunner, type CompileWatch, type ProgramNames } from './watch-runner';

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
} from './types';
export type { CompiledWatch, CompileWatch } from './watch-runner';

const NO_NAMES: ProgramNames = { values: () => [], refs: () => [] };

export class DebugSession implements DebugHooks {
	private readonly settings: DebugSettings;
	private readonly context: DebugContext;
	private readonly adapter: Adapter;
	private names = NO_NAMES;
	private run: RunDebugger | undefined;

	/** Throws a RangeError for a breakpoint list the debugger does not take. */
	constructor(
		host: ProgramDebugger,
		private readonly table: DebugTable,
		services: RuntimeServices,
		compile: CompileWatch,
	) {
		this.settings = new DebugSettings(host);
		const slot = services.guard;
		this.adapter = services.adapter;
		this.adapter.typedRefs = true;
		this.context = {
			host,
			points: table.points,
			slot,
			reader: new ValueReader(table.classes, services.adapter),
			watches: new WatchRunner(
				compile,
				{ values: () => this.names.values(), refs: () => this.names.refs() },
				slot,
				services.session,
			),
		};
	}

	get active(): boolean {
		return this.run !== undefined;
	}

	enter(
		procedure: number,
		refs: () => readonly Ref[],
		values: () => readonly unknown[],
	): DebugFrameHook {
		const { run } = this;
		if (!run) return IDLE;
		const entry = this.table.procedures[procedure] as DebugProcedure;
		const { depth } = this.context.slot.g;
		return run.enter(new ActiveFrame(run, procedure, entry, depth, refs, values));
	}

	define(values: () => readonly unknown[], refs: () => readonly Ref[]): void {
		let made: readonly Ref[] | undefined;
		this.names = { values, refs: () => (made ??= refs()) };
	}

	argument(
		ref: Ref,
		vt: number,
		className: string | undefined,
		checked: boolean,
	): MaybePromise<Ref> {
		return argument(this.adapter, ref, vt, className, checked);
	}

	own<T extends Ref>(ref: T): T {
		return this.context.reader.mark(ref);
	}

	begin(): void {
		const { slot } = this.context;
		this.run = undefined;
		// A call the host makes while selecting settings queues like one made while paused.
		slot.computing = false;
		try {
			const settings = this.settings.sample();
			if (settings) this.run = new RunDebugger(this.context, settings);
		} finally {
			slot.computing = true;
		}
		slot.poll();
	}

	end(): void {
		this.run = undefined;
	}

	assertion(): void {
		this.run?.assertion();
	}

	dispose(): void {
		this.run?.dispose();
	}
}
