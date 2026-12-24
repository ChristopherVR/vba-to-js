// The execution bounds generated code reaches as `$c`. Each run gets a fresh shared `LimitGuard`
// (`vba-interpreter/exec`: steps, time, call depth, cancel, yields and the runtime's work meter);
// `RunSlot` is the stable object the compiled program holds, pointing at the guard of the run in
// progress. A procedure reads `$c.g` once on entry; its hot path is `$g.step()`.
//
// Every await of a host Promise goes through `park`, which races it against the run's deadline
// and cancel and records that the run is waiting, so a call into the program made meanwhile
// queues behind the run instead of interleaving with it (the contract's re-entry rule).
import {
	LimitGuard,
	type CancelSources,
	type VbaExecLimits,
	type LastingRace,
} from 'vba-interpreter/exec';
import { TerminationQueue, type MaybePromise, type WorkMeter } from 'vba-interpreter/runtime';
import type { Terminable } from './lifetime';
import { Pins } from './pins';

/** A wait of the run: open while it waits on its host, with the handlers that run inside it. */
interface Wait {
	readonly open: boolean;
	readonly work: Promise<void>[];
	failure?: { readonly error: unknown };
	/** What was waited for has come. */
	over?: true;
}

/** A run a host member started and waits for, and the wait of the run on that member. */
interface NestedRun {
	host?: Wait;
}

/** The handlers that ran inside a wait have ended. */
async function drained(wait: Wait): Promise<void> {
	while (wait.work.length > 0) await wait.work.shift();
}

/** The most procedures an error's stack lists (the innermost ones). */
const TRACED = 64;

/** The run's limits, and the line each level was called from. */
export class RunGuard extends LimitGuard {
	/** By call depth: the line-table index of the statement running when the level was entered. */
	private readonly callers: number[] = [-1];
	/** Objects of the project's classes made and not known to have terminated. */
	objects = 0;
	private trace: { readonly error: unknown; readonly lines: readonly number[] } | null = null;

	constructor(
		private readonly slot: { ln: number },
		limits: VbaExecLimits,
		cancel: CancelSources,
		now: () => number,
	) {
		super(limits, cancel, now);
	}

	override enter(): void {
		super.enter();
		this.callers[this.depth] = this.slot.ln;
	}

	/** Leaves the level `depth`: the caller's statement goes on. */
	exit(depth: number): void {
		this.depth = depth - 1;
		this.slot.ln = this.callers[depth] as number;
	}

	/** An error reached the level `depth`: where it came from is kept while it goes on. */
	fail(error: unknown, depth: number): void {
		if (this.trace?.error !== error) this.trace = { error, lines: this.linesFrom(0) };
		this.depth = depth;
	}

	/** The lines `error` left, innermost first, down to the level `base` it was started from. */
	linesOf(error: unknown, base: number): readonly number[] {
		const { trace } = this;
		if (!trace || trace.error !== error) return this.linesFrom(base);
		return trace.lines.slice(0, Math.max(1, trace.lines.length - base));
	}

	private linesFrom(base: number): number[] {
		const out = [this.slot.ln];
		for (let d = this.depth; d > base + 1 && out.length < TRACED; d--)
			out.push(this.callers[d] as number);
		return out;
	}
}

/** The `maxObjects` option. */
export function objectLimit(limit = 10_000_000): number {
	if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Invalid maxObjects');
	return limit;
}

export class RunSlot implements WorkMeter {
	/** The guard of the run in progress (or of the last one, closed). */
	g: RunGuard;
	/** The most objects of the project's classes a run may make. */
	maxObjects = objectLimit();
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
		this.g = new RunGuard(this, limits, cancel, now);
	}

	/** Between `begin` and `end`. */
	private running = false;
	/** The run waited on its host since document events were last taken. */
	waited = false;
	/** Host event continuations of this run, across nested interactions. */
	continuations = 0;
	/** Called when a run starts (per-run counts kept elsewhere). */
	onBegin: () => void = () => undefined;
	private wait: Wait | null = null;
	/** Nested runs whose host member has not returned its Promise yet, innermost last. */
	private readonly started: NestedRun[] = [];
	private waiters: (() => void)[] = [];

	/** Starts a run (or, not `cancellable`, the program's loading): a fresh guard, armed now. */
	begin(cancellable = true): RunGuard {
		this.g.close();
		this.g = new RunGuard(this, this.limits, this.cancel, this.now);
		this.ln = -1;
		this.q = new TerminationQueue<Terminable>();
		this.pins.queue = this.q;
		this.running = true;
		this.computing = true;
		this.waited = false;
		this.continuations = 0;
		this.wait = null;
		this.started.length = 0;
		this.onBegin();
		if (cancellable) this.g.checkCancel();
		return this.g;
	}

	/** Ends a run: releases the guard's timer and abort listener. */
	end(): void {
		this.running = false;
		this.computing = false;
		this.pins.unpin(0);
		this.g.close();
		this.notify();
	}

	/** Generated code runs: whatever its callers wait for, the run computes. */
	resume(): void {
		if (this.running) this.computing = true;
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
		// A run already waiting: `p` is the program's own work around that wait (a late-bound call, an
		// event being raised), which goes on when the wait inside it ends.
		const { g } = this;
		if (p !== undefined && !this.computing) {
			const started = this.started.pop();
			return started ? this.hosted(started, p) : g.wait(p);
		}
		const outer = this.wait;
		const mine: Wait = { open: p !== undefined, work: [] };
		this.wait = mine;
		this.computing = false;
		if (mine.open) this.notify();
		try {
			if (p === undefined) {
				await this.breakable(g.pause());
				return undefined;
			}
			this.waited = true;
			return await this.breakable(g.wait(p));
		} finally {
			if (mine.work.length > 0) await drained(mine);
			this.answered(g, mine, outer);
		}
	};

	/** What the run waited for in `mine` has come: it computes again, unless it is over. */
	private answered(g: RunGuard, mine: Wait, outer: Wait | null): void {
		mine.over = true;
		if (this.g !== g) return;
		this.wait = outer;
		this.computing = this.running;
		// The host may have swallowed what ended a handler: it ends the run all the same.
		if (mine.failure) throw mine.failure.error;
	}

	/** Waits for a host member that started a run (`nest`), which may end before the member does. */
	private async hosted<T>(started: NestedRun, p: Promise<T>): Promise<T> {
		const { g } = this;
		const mine: Wait = { open: true, work: [] };
		started.host = mine;
		this.waited = true;
		try {
			return await this.breakable(g.wait(p));
		} finally {
			if (mine.work.length > 0) await drained(mine);
			this.answered(g, mine, null);
		}
	}

	/** Awaits a run that a host member started inside this one; what is left of the member is a wait. */
	async nest<T>(p: Promise<T>): Promise<T> {
		const { g } = this;
		const run: NestedRun = {};
		this.started.push(run);
		try {
			return await g.wait(p);
		} finally {
			const at = this.started.indexOf(run);
			if (at >= 0) this.started.splice(at, 1);
			if (this.g === g && this.running && run.host && !run.host.over) {
				this.wait = run.host;
				this.computing = false;
				this.notify();
			}
		}
	}

	/**
	 * Sees a Promise of a host that the runtime waits on itself (a default member it reads, a value
	 * it goes on to store). What follows the answer is the run computing again, or nothing when the
	 * run is over.
	 */
	readonly awaits = <T>(p: Promise<T>): Promise<T> => {
		const { g } = this;
		// Inside a wait already: what went on after the answer before this one waits again.
		if (this.wait) this.computing = false;
		const goOn = async (): Promise<void> => {
			if (this.g === g && this.wait) await drained(this.wait);
			g.checkEnded();
			if (this.g === g) this.resume();
		};
		return p.then(
			(v) => goOn().then(() => v),
			(e: unknown) =>
				goOn().then(() => {
					throw e;
				}),
		);
	};

	/**
	 * Rejects when a debugger ends a paused run for a reason the guard cannot see (a poll-only
	 * cancel, dispose), so an evaluation waiting on the host ends with its run.
	 */
	breaker: LastingRace | undefined;

	private breakable<T>(wait: Promise<T>): Promise<T> {
		return this.breaker ? this.breaker.against(wait) : wait;
	}

	/**
	 * Waits for a debugger's command. Not a wait on the host: no event handler runs inside it, and
	 * a program run asked for meanwhile queues.
	 */
	async halt<T>(p: Promise<T>): Promise<T> {
		const outer = this.wait;
		this.wait = { open: false, work: [] };
		this.computing = false;
		try {
			return await this.g.wait(p);
		} finally {
			this.wait = outer;
			this.computing = true;
		}
	}

	/** True when `during` may be called: the run waits on its host. */
	get receptive(): boolean {
		return !this.computing && this.wait?.open === true;
	}

	/**
	 * Runs an event handler inside the wait of the run (a form shown modally). The run goes on
	 * after the last of them, so they nest and never interleave with it.
	 */
	during<T>(work: () => MaybePromise<T>): Promise<T> {
		const wait = this.wait as Wait;
		this.computing = true;
		const job = (async () => work())();
		const settled = job
			.then(
				() => undefined,
				(error: unknown) => {
					wait.failure ??= { error };
				},
			)
			.then(() => {
				this.computing = false;
				this.notify();
			});
		wait.work.push(settled);
		return settled.then(() => job);
	}

	/** Settles when the run next waits on its host, or ends. */
	nextWait(): Promise<void> {
		return new Promise((resolve) => this.waiters.push(resolve));
	}

	private notify(): void {
		const { waiters } = this;
		this.waiters = [];
		for (const w of waiters) w();
	}
}
