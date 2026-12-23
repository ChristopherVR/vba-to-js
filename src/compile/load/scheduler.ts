// One run at a time for a compiled program. Program runs (`run`, `fireEvent`), host callbacks into
// objects the program made and `reset` go through one queue, each run on a fresh limit guard, and
// each ends the same way as in the interpreter: objects due for Class_Terminate are collected, the
// files still open are written back (a run ended by `End` closes them instead, and that closing is
// awaited before the result is given), file work the run left waiting stops, and the ending is
// mapped to a `VbaRunResult` by the shared outcome mapping.
//
// A call that arrives while a run computes (a host member the macro called calling back
// synchronously, a runtime operation reading a default member) runs inside that run, as VBA does.
// One that arrives while the run waits on its host queues behind it, so runs never interleave.
import {
	completed,
	notRun,
	outcomeOf,
	VbaCallbackFailure,
	type VbaRunResult,
	type VbaStackFrame,
} from 'vba-interpreter/exec';
import {
	escape,
	flushDebug,
	VbaAbort,
	type MaybePromise,
	type Value,
} from 'vba-interpreter/runtime';
import type { RunEntry } from '../rt/entry';
import { isP } from '../rt/promise';
import type { RuntimeServices } from '../rt/runtime';

/** Where the statement running is, when generated code tracked it. */
export type ErrorLocator = (line: number) => VbaStackFrame | undefined;

/** The work of one run: a procedure called with its arguments. */
export type RunBody = () => MaybePromise<Value>;

const DISPOSED = 'The program has been disposed';

/**
 * Runs file work whose failure no longer changes the result (the run already failed). It takes a
 * function, so a synchronous throw is caught here too: a run's Promise never rejects.
 */
function settled(work: () => MaybePromise<void>): MaybePromise<void> {
	try {
		const r = work();
		return isP(r) ? r.then(undefined, () => undefined) : undefined;
	} catch {
		return undefined;
	}
}

const andThen = <T, R>(x: MaybePromise<T>, f: (v: T) => MaybePromise<R>): MaybePromise<R> =>
	isP(x) ? x.then(f) : f(x);

const isValue = (v: unknown): v is Value => typeof v === 'object' && v !== null && 'vt' in v;

export class RunScheduler implements RunEntry {
	private queue: Promise<unknown> = Promise.resolve();
	/** Queued or running work. */
	private pending = 0;
	/** Runs in progress: more than one only when a call joined a computing run. */
	private active = 0;
	/** The closing of the files an `End` started, awaited before the run's result is given. */
	private closing: MaybePromise<void> | null = null;
	private disposed = false;

	constructor(
		private readonly services: RuntimeServices,
		private readonly locate: ErrorLocator,
		private readonly projectName: string,
	) {
		services.entry.attach(this);
	}

	get isRunning(): boolean {
		return this.pending > 0 || this.active > 0;
	}

	/** The run a newcomer joins: one in progress that is computing (the newcomer is on its stack). */
	private get joinable(): boolean {
		return this.active > 0 && this.services.guard.computing;
	}

	/** A program run: inside the run in progress when it computes, else queued behind the work. */
	run(body: RunBody, returns: boolean): Promise<VbaRunResult> {
		if (this.disposed) return Promise.resolve(notRun(51, DISPOSED));
		if (this.joinable) return this.nested(body, returns);
		return this.serial(() => this.execute(body, returns));
	}

	/** `reset()`: module state and open files, after the work queued before it. */
	reset(): Promise<void> {
		return this.serial(() => this.services.reset());
	}

	/** Stops the program: file work in progress stops, what is open is written back if it can be. */
	dispose(): void {
		this.disposed = true;
		this.services.debugger?.dispose();
		this.services.session.files.endWork();
		settled(() => this.services.reset());
	}

	/**
	 * A host's call into an object of the program (a member of a class instance it holds, a
	 * WithEvents handler): inside the run in progress, else a run of its own, queued behind any
	 * work waiting to start. A failure reaches the host as a `VbaCallbackFailure`; `halted` is
	 * what the call answers after `End`.
	 *
	 * Unlike `run`, a call made while a run is in progress always joins it, waiting or not: a
	 * compiled run also awaits its own async procedures and event handlers, and the runtime calls
	 * back into the program's objects from those continuations (the second handler of an event,
	 * a default member read on the result of another), which must never queue behind the run
	 * they belong to.
	 */
	enter<T>(work: () => MaybePromise<T>, halted: T): MaybePromise<T> {
		if (this.active > 0) return work();
		if (this.disposed) throw new VbaCallbackFailure(notRun(51, DISPOSED));
		if (this.pending === 0 && this.active === 0) return this.callback(work, halted);
		return this.serial(() => this.callback(work, halted));
	}

	enterModal<T>(waiting: () => boolean, work: () => MaybePromise<T>, halted: T): MaybePromise<T> {
		if (this.active === 0 || this.joinable) return this.enter(work, halted);
		return this.duringWait(waiting, work, halted);
	}

	private async duringWait<T>(
		waiting: () => boolean,
		work: () => MaybePromise<T>,
		halted: T,
	): Promise<T> {
		const slot = this.services.guard;
		while (this.active > 0 && waiting()) {
			if (slot.receptive) return slot.during(work);
			await slot.nextWait();
		}
		if (this.active === 0) return this.enter(work, halted);
		return this.serial(() => this.callback(work, halted));
	}

	private serial<T>(work: () => MaybePromise<T>): Promise<T> {
		this.pending++;
		const next = this.queue.then(work);
		const done = next.finally(() => this.pending--);
		this.queue = done.catch(() => undefined);
		return done;
	}

	private async execute(body: RunBody, returns: boolean): Promise<VbaRunResult> {
		if (this.disposed) return notRun(51, DISPOSED);
		const slot = this.services.guard;
		this.active++;
		try {
			slot.begin();
			this.services.debugger?.begin();
			const started = body();
			// Not a wait on the host: the program's own procedures park theirs.
			const value = isP(started) ? await slot.g.wait(started) : started;
			// The host holds what it receives: it never terminates behind the host's back.
			if (returns && value) escape(value);
			await this.services.hostEvents.last();
			await this.services.life.drain();
			// Files still open are written back, so the host sees what the run wrote.
			await this.consumeClosing();
			await this.services.session.files.flush();
			return completed(returns ? value : undefined, slot.g.executed);
		} catch (e) {
			const result = this.outcome(e);
			await settled(this.closingWork());
			return result;
		} finally {
			this.active--;
			this.finish();
		}
	}

	/** `run` called from inside a computing run (as `Application.Run`): runs in that run. */
	private async nested(body: RunBody, returns: boolean): Promise<VbaRunResult> {
		const slot = this.services.guard;
		const base = slot.g.depth;
		this.active++;
		try {
			const { q } = slot;
			const since = q.mark;
			const started = body();
			// An async procedure answers after the caller went on: until the host holds the result,
			// no statement of the caller may collect it.
			const due = returns && isP(started) ? q.take(0, since) : [];
			const value = isP(started) ? await slot.nest(started) : started;
			if (returns && value) escape(value);
			for (const o of due) slot.q.push(o, base);
			return completed(returns ? value : undefined, slot.g.executed);
		} catch (e) {
			return this.outcome(e, base);
		} finally {
			this.active--;
		}
	}

	private callback<T>(work: () => MaybePromise<T>, halted: T): MaybePromise<T> {
		this.active++;
		const end = (value: T): MaybePromise<T> => {
			try {
				if (isValue(value)) escape(value);
				const ended = andThen(this.services.life.drain(), () =>
					andThen(this.consumeClosing(), () => this.services.session.files.flush()),
				);
				if (isP(ended))
					return ended.then(
						() => this.close(value),
						(e: unknown) => this.fail(e, halted),
					);
				return this.close(value);
			} catch (e) {
				return this.fail(e, halted);
			}
		};
		let r: MaybePromise<T>;
		try {
			this.services.guard.begin();
			this.services.debugger?.begin();
			r = work();
		} catch (e) {
			return this.fail(e, halted);
		}
		if (isP(r)) return r.then(end, (e: unknown) => this.fail(e, halted));
		return end(r);
	}

	private close<T>(value: T): T {
		this.active--;
		this.finish();
		return value;
	}

	/**
	 * Ends a callback that failed or ran `End`: the files it left open are written back (or the
	 * closing `End` started finishes) before the run ends, since its end stops all file work.
	 */
	private fail<T>(e: unknown, halted: T): MaybePromise<T> {
		const result = this.outcome(e);
		const end = (): T => {
			this.close(undefined);
			if (result.ok) return halted;
			throw new VbaCallbackFailure(result);
		};
		const closing = settled(this.closingWork());
		return isP(closing) ? closing.then(end) : end();
	}

	/** Ends a run: its guard is released and file work it left waiting stops at its next call. */
	private finish(): void {
		this.services.guard.end();
		this.services.debugger?.end();
		flushDebug(this.services.session);
		this.services.session.files.endWork();
	}

	/** What a run that failed answers; `base` is the call depth it started from. */
	private outcome(e: unknown, base = 0): VbaRunResult {
		// `End` resets module state and closes every file; the run's result waits for the closing.
		if (e instanceof VbaAbort && e.reason === 'end') {
			this.closing = settled(() => this.services.reset());
		}
		return outcomeOf(e, {
			steps: this.services.guard.g.executed,
			projectName: this.projectName,
			stack: this.services.guard.g
				.linesOf(e, base)
				.map((line) => this.locate(line))
				.filter((frame) => frame !== undefined),
		});
	}

	/** Waits for the closing an `End` started, or writes back the files still open. */
	private closingWork(): () => MaybePromise<void> {
		const closing = this.closing;
		this.closing = null;
		return closing === null ? () => this.services.session.files.flush() : () => closing;
	}

	/** The closing a nested run's `End` started, before a run that went on ends. */
	private consumeClosing(): MaybePromise<void> {
		const closing = this.closing;
		this.closing = null;
		return closing ?? undefined;
	}
}
