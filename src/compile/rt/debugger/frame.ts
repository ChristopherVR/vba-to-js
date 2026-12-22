// One activation of a procedure in a debugged run: where it stands and how to reach its variables.
import type { MaybePromise, Ref } from 'vba-interpreter/runtime';
import type { DebugPoint, DebugProcedure } from '../../abi/debug-table';
import type { DebugFrameHook } from '../debug-hooks';
import type { RunDebugger } from './run';

export class ActiveFrame implements DebugFrameHook {
	/** The last pause point passed. */
	point: DebugPoint | null = null;
	private made: readonly Ref[] | null = null;

	constructor(
		private readonly run: RunDebugger,
		readonly index: number,
		readonly procedure: DebugProcedure,
		readonly depth: number,
		private readonly makeRefs: () => readonly Ref[],
		/** `Me`, With subjects and local constants, as they are now. */
		readonly values: () => readonly unknown[],
	) {}

	/** References to `procedure.variables`, made when the debugger first looks. */
	get refs(): readonly Ref[] {
		return (this.made ??= this.makeRefs());
	}

	at(point: number): boolean {
		return this.run.before(this, point);
	}

	after(): boolean {
		return this.run.after(this);
	}

	pause(): MaybePromise<void> {
		return this.run.pause(this);
	}

	leave(): void {
		this.run.leave(this);
	}
}

/** The frame of a procedure in a run nobody debugs. */
export const IDLE: DebugFrameHook = Object.freeze({
	at: () => false,
	after: () => false,
	pause: () => undefined,
	leave: () => undefined,
});
