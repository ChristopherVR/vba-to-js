// Runs a compiled watch inside a paused run, and puts back what the statement paused at relies on:
// `Err`, the call depth, the borrows and the line it reports.
import type { MaybePromise, Ref, Value, VbaSession } from 'vba-interpreter/runtime';
import type { RunSlot } from '../guard';
import { isP } from '../promise';
import type { ActiveFrame } from './frame';

export type WatchKind = 'value' | 'assign';

/** A watch compiled by the pipeline; its function takes `args` in order. */
export interface CompiledWatch {
	readonly args: readonly {
		readonly from: 'frameRef' | 'frameValue' | 'programRef' | 'programValue';
		readonly index: number;
	}[];
	/** Gives the value, or why there is none. */
	readonly run: (...args: readonly unknown[]) => MaybePromise<Value | string>;
}

/** Compiles what the user typed for frame-table entry `procedure`, or answers why it cannot. */
export type CompileWatch = (
	procedure: number,
	line: number,
	text: string,
	kind: WatchKind,
) => CompiledWatch | string;

/** The program's own names (`$.dbgDef`). */
export interface ProgramNames {
	readonly values: () => readonly unknown[];
	readonly refs: () => readonly Ref[];
}

export class WatchRunner {
	constructor(
		private readonly compile: CompileWatch,
		private readonly names: ProgramNames,
		private readonly slot: RunSlot,
		private readonly session: VbaSession,
	) {}

	/** The watch's value, or the message of a compile error. */
	async run(f: ActiveFrame, text: string, kind: WatchKind): Promise<Value | string> {
		const { slot } = this;
		const { g, ln, waited } = slot;
		const { depth } = g;
		const pins = slot.pins.size;
		const restore = this.session.err.save();
		// The run computes again, so a call the host makes from one of its members joins it.
		slot.computing = true;
		try {
			const watch = this.compile(f.index, f.point?.line ?? 0, text, kind);
			if (typeof watch === 'string') return watch;
			const value = watch.run(...this.arguments(f, watch));
			return isP(value) ? await g.wait(value) : value;
		} finally {
			// A cancelled run may be over, and the next one started, before the watch lets go.
			if (slot.g === g) {
				slot.pins.unpin(pins);
				g.depth = depth;
				slot.ln = ln;
				slot.waited = waited;
				slot.computing = false;
				restore();
			}
		}
	}

	private arguments(f: ActiveFrame, watch: CompiledWatch): unknown[] {
		const from = {
			frameRef: () => f.refs,
			frameValue: f.values,
			programRef: this.names.refs,
			programValue: this.names.values,
		};
		return watch.args.map((a) => from[a.from]()[a.index]);
	}
}
