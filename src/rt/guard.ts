// Execution bounds for generated code. Lowering injects `if (++$c.n >= $c.lim) $c.check()` at every
// loop back-edge and procedure entry and `if (++$c.d > $c.dmax) $c.deep()` on entry, so the hot
// path is one increment and one compare; the slow path here enforces the step budget, the
// wall-clock budget and the AbortSignal, and raises the never-trappable `VbaAbort`. Every await
// of a host Promise goes through `wait`, which races it against the run's deadline and the
// signal, so a host that never answers cannot hold a run past its limits.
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
	/** Rejects when the run's time is up or the signal aborts; raced against every host Promise. */
	private stop: Promise<never> | null = null;
	private disarm: (() => void) | null = null;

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
		this.armStop();
	}

	/** Ends a run: releases the deadline timer and the abort listener. */
	end(): void {
		this.disarm?.();
		this.disarm = null;
		this.stop = null;
	}

	/** A host Promise, bounded by the run's deadline and the abort signal. */
	readonly wait = <T>(p: Promise<T>): Promise<T> => (this.stop ? Promise.race([p, this.stop]) : p);

	private armStop(): void {
		this.end();
		let reject: (e: VbaAbort) => void = () => undefined;
		const stop = new Promise<never>((_, r) => {
			reject = r;
		});
		stop.catch(() => undefined);
		const ms = this.deadline - this.now();
		const timer = Number.isFinite(ms)
			? setTimeout(
					() => reject(new VbaAbort('limit', 'Time limit exceeded')),
					Math.max(0, Math.min(ms, 2 ** 31 - 1)),
				)
			: undefined;
		const onAbort = (): void => {
			// The next step check (procedure entry or loop back-edge) runs the slow path too.
			this.lim = -1;
			reject(new VbaAbort('cancel', 'Cancelled'));
		};
		this.signal?.addEventListener('abort', onAbort, { once: true });
		this.stop = stop;
		this.disarm = () => {
			if (timer !== undefined) clearTimeout(timer);
			this.signal?.removeEventListener('abort', onAbort);
		};
	}

	/** The slow path of a step: enforces the bounds, then schedules the next check. */
	readonly check = (): void => {
		if (this.n > this.limits.maxSteps) throw new VbaAbort('limit', 'Step limit exceeded');
		this.poll();
		this.arm();
	};

	/** Call depth exceeded: VBA's "Out of stack space", error 28, trappable as in VBA. */
	readonly deep = (): never => {
		this.d--;
		throw new VbaRuntimeError(28);
	};

	private poll(): void {
		if (this.signal?.aborted) throw new VbaAbort('cancel', 'Cancelled');
		if (this.now() > this.deadline) throw new VbaAbort('limit', 'Time limit exceeded');
	}

	private arm(): void {
		this.lim = Math.min(this.n + CHECK_INTERVAL, this.limits.maxSteps + 1);
	}
}
