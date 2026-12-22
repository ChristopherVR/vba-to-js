// How a call from outside a run reaches the program: a host calling a member of an object the
// program made, or a host object raising an event a WithEvents handler listens to. Such a call
// joins the run in progress when that run is computing (the host was called from it and called
// back), and otherwise runs as a callback with a run of its own, queued behind the work in
// progress. The loader attaches the program's scheduler; until then calls run as they come.
import type { MaybePromise } from 'vba-interpreter/runtime';

export interface RunEntry {
	/**
	 * Runs `work` inside the run in progress or as a callback of its own. `halted` is what the call
	 * answers when the callback ends with `End`.
	 */
	enter<T>(work: () => MaybePromise<T>, halted: T): MaybePromise<T>;
	/**
	 * As `enter`, for an event of a form the run may be waiting on (a modal Show, while `waiting`):
	 * it runs inside that wait, and behind the run when it waits on something else.
	 */
	enterModal<T>(waiting: () => boolean, work: () => MaybePromise<T>, halted: T): MaybePromise<T>;
}

const DIRECT: RunEntry = {
	enter: (work) => work(),
	enterModal: (_waiting, work) => work(),
};

/** The stable entry classes and event slots hold; the loader points it at the scheduler. */
export class CallEntry implements RunEntry {
	private target: RunEntry = DIRECT;

	attach(target: RunEntry): void {
		this.target = target;
	}

	enter<T>(work: () => MaybePromise<T>, halted: T): MaybePromise<T> {
		return this.target.enter(work, halted);
	}

	enterModal<T>(waiting: () => boolean, work: () => MaybePromise<T>, halted: T): MaybePromise<T> {
		return this.target.enterModal(waiting, work, halted);
	}
}
