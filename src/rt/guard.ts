// Execution bounds for generated code. Lowering injects `if (++$c.n >= $c.lim) $c.check()` at every
// loop back-edge and procedure entry and `if (++$c.d > $c.dmax) $c.deep()` on entry, so the hot
// path is one increment and one compare; the slow path here enforces the step budget, the
// wall-clock budget and the AbortSignal, and raises the never-trappable `VbaAbort`.
import { VbaAbort, VbaRuntimeError } from 'vba-interpreter/runtime';

/** How often (in steps) the clock and the signal are read. */
export const CHECK_INTERVAL = 4096;

export interface GuardLimits {
	readonly maxSteps: number;
	readonly maxMillis: number;
	readonly maxCallDepth: number;
}

export class ExecGuard {
	/** Steps executed in the current run. */
	n = 0;
	/** The step count at which `check` runs next. */
	lim = CHECK_INTERVAL;
	/** Current call depth. */
	d = 0;
	/** Deepest call allowed. */
	dmax: number;
	/** The line-table index of the statement running (for error locations); -1 when unknown. */
	ln = -1;
	private deadline = Number.POSITIVE_INFINITY;

	constructor(
		private readonly limits: GuardLimits,
		private readonly signal: AbortSignal | undefined,
		private readonly now: () => number,
	) {
		this.dmax = limits.maxCallDepth;
	}

	/** Starts a run: resets the counters and arms the clock. */
	begin(): void {
		this.n = 0;
		this.d = 0;
		this.ln = -1;
		this.deadline = this.now() + this.limits.maxMillis;
		this.arm();
		this.poll();
	}

	/** The slow path of a step: enforces the bounds, then schedules the next check. */
	readonly check = (): void => {
		if (this.n > this.limits.maxSteps) throw new VbaAbort('limit', 'Step limit exceeded');
		this.poll();
		this.arm();
	};

	/** Call depth exceeded: VBA's "Out of stack space" is error 28, but a limit is not trappable. */
	readonly deep = (): never => {
		this.d--;
		throw new VbaAbort('limit', `${new VbaRuntimeError(28).description} (call depth limit)`);
	};

	private poll(): void {
		if (this.signal?.aborted) throw new VbaAbort('cancel', 'Cancelled');
		if (this.now() > this.deadline) throw new VbaAbort('limit', 'Time limit exceeded');
	}

	private arm(): void {
		this.lim = Math.min(this.n + CHECK_INTERVAL, this.limits.maxSteps + 1);
	}
}
