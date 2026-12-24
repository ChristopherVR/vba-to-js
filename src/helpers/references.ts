// Who counts the references to an object, for Class_Terminate ([MS-VBAL] 5.2.4.3.2). The counts
// and the queue of what is due are the runtime's; `lifetime.ts` says when a statement collects.
import { TerminationQueue, type Counted } from 'vba-interpreter/runtime';
import { openForms } from './form-registry';
import { read, terminatorOf } from './lookup';

/** What counts the references to an object: a class instance, or a Collection's own store. */
export const owners = new WeakMap<object, Counted>();

/** Instances no counted reference holds, waiting for the end of the statement that dropped them. */
export const due = new TerminationQueue<Instance>();

/**
 * Translated procedures in progress, and the run they belong to: `End` leaves the objects of a
 * run as they are, and none of them terminates afterwards.
 */
export const activity = { depth: 0, run: 0, failing: false };

/** The objects of calls in progress, with the depth of the procedure whose statement has them. */
let receivers: { readonly value: unknown; readonly depth: number }[] = [];

/** `value` is the object of a call: it terminates before other temporary objects of the statement. */
export function receive(value: unknown): void {
	if (activity.depth > 0 && typeof value === 'object' && value !== null)
		receivers.push({ value, depth: activity.depth });
}

/** What the end of a call took from variables of the caller. */
let replaced: { readonly value: unknown; readonly depth: number }[] = [];

/** `value` is what a variable held before the end of a call stored in it. */
export function replacedByCall(value: unknown): void {
	if (activity.depth > 0 && typeof value === 'object' && value !== null)
		replaced.push({ value, depth: activity.depth });
}

/** The values that the calls of the statement at this depth replaced, now that they are gone. */
export function goneWithCalls(): unknown[] {
	if (replaced.length === 0) return [];
	const own = replaced.filter((r) => r.depth >= activity.depth);
	replaced = replaced.filter((r) => r.depth < activity.depth);
	return own.map((r) => r.value);
}

/** The objects of the calls that the statement at this depth made, once it has let go of them. */
export function received(): unknown[] {
	if (receivers.length === 0) return [];
	const own = receivers.filter((r) => r.depth >= activity.depth);
	receivers = receivers.filter((r) => r.depth < activity.depth);
	return own.filter((r) => r.depth === activity.depth).map((r) => r.value);
}

/** Counts the references to an instance of a translated class, and runs its Class_Terminate. */
export class Instance implements Counted {
	private refs = 0;
	private escaped = false;
	private finished = false;
	private readonly run = activity.run;
	constructor(
		private readonly target: object,
		/** Gives up what the instance's own fields hold, once it has terminated. */
		private readonly releaseFields: () => void = () => undefined,
	) {}
	retain(): void {
		this.refs++;
	}
	release(): void {
		if (this.refs > 0 && --this.refs === 0 && !this.escaped && !this.finished)
			due.push(this, activity.depth);
	}
	/** Held where references are not counted (JavaScript code): never terminated. */
	escape(): void {
		this.escaped = true;
	}
	/** Runs Class_Terminate; the Promise of one that waits, in an asynchronous translation. */
	terminate(): unknown {
		if (this.finished || this.escaped || this.refs || this.run !== activity.run) return undefined;
		this.finished = true;
		// The last reference to a form takes it out of `UserForms` without an Unload.
		openForms.delete(this.target);
		const key = terminatorOf(this.target);
		const hook = key && read(this.target, key);
		// The fields go too when Class_Terminate fails.
		let waits = false;
		try {
			const done: unknown =
				typeof hook === 'function' ? Reflect.apply(hook, this.target, []) : undefined;
			waits = done instanceof Promise;
			return waits ? (done as Promise<unknown>).finally(this.releaseFields) : undefined;
		} finally {
			if (!waits) this.releaseFields();
		}
	}
}
