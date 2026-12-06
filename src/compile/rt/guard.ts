// The execution bounds generated code reaches as `$c`. Each run gets a fresh shared `LimitGuard`
// (`vba-interpreter/exec`: steps, time, call depth, cancel, yields and the runtime's work meter);
// `RunSlot` is the stable object the compiled program holds, pointing at the guard of the run in
// progress. A procedure reads `$c.g` once on entry; its hot path is `$g.step()`.
//
// Every await of a host Promise goes through `park`, which races it against the run's deadline
// and cancel and records that the run is waiting, so a call into the program made meanwhile
// queues behind the run instead of interleaving with it (the contract's re-entry rule).
import { LimitGuard, type CancelSources, type VbaExecLimits } from 'vba-interpreter/exec';
import { TerminationQueue, type WorkMeter } from 'vba-interpreter/runtime';
import { Pins, type Terminable } from './lifetime';

export class RunSlot implements WorkMeter {
	/** The guard of the run in progress (or of the last one, closed). */
	g: LimitGuard;
	/** The line-table index of the statement running (for error locations); -1 when unknown. */
	ln = -1;
	/** True while a run executes JavaScript; false while it waits on its host or yields. */
	computing = false;
	/** Objects whose Class_Terminate may be due, collected at the end of statements. */
	q = new TerminationQueue<Terminable>();
	/** Arrays and temporaries borrowed by the calls of the statements in progress. */
	readonly pins = new Pins();

	constructor(
		private readonly limits: VbaExecLimits,
		private readonly cancel: CancelSources,
		/** The clock the limits are read against (tests pass a fake one). */
		private readonly now: () => number = Date.now,
	) {
		this.g = new LimitGuard(limits, cancel, now);
	}

	/** Starts a run: a fresh guard, armed now. */
	begin(): LimitGuard {
		this.g.close();
		this.g = new LimitGuard(this.limits, this.cancel, this.now);
		this.ln = -1;
		this.q = new TerminationQueue<Terminable>();
		this.computing = true;
		this.g.checkCancel();
		return this.g;
	}

	/** Ends a run: releases the guard's timer and abort listener. */
	end(): void {
		this.computing = false;
		this.pins.unpin(0);
		this.g.close();
	}

	/** The runtime's work meter: big string and array operations charge the current run. */
	charge(work: number): void {
		this.g.charge(work);
	}

	/**
	 * Called inside one long runtime operation (a RegExp search, a file copy): ends the run when it
	 * is out of time or cancelled.
	 */
	poll(): void {
		this.g.poll();
	}

	/**
	 * Waits for a host Promise (or, with none, yields to the event loop once), bounded by the run's
	 * deadline and cancel.
	 */
	readonly park = async <T>(p?: Promise<T>): Promise<T | undefined> => {
		this.computing = false;
		try {
			if (p !== undefined) {
				return await this.g.wait(p);
			}
			await this.g.pause();
			return undefined;
		} finally {
			this.computing = true;
		}
	};
}
