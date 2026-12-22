// Who counts the references to an object, for Class_Terminate ([MS-VBAL] 5.2.4.3.2). The counts
// and the queue of what is due are the runtime's; `lifetime.ts` says when a statement collects.
import { TerminationQueue, type Counted } from 'vba-interpreter/runtime';

/** What counts the references to an object: a class instance, or a Collection's own store. */
export const owners = new WeakMap<object, Counted>();

/** Instances no counted reference holds, waiting for the end of the statement that dropped them. */
export const due = new TerminationQueue<Instance>();

/**
 * Translated procedures in progress, and the run they belong to: `End` leaves the objects of a
 * run as they are, and none of them terminates afterwards.
 */
export const activity = { depth: 0, run: 0 };

/** A class's own Class_Terminate, a private member that no late-bound name reaches. */
function terminator(target: object): (() => unknown) | undefined {
	for (let o: object | null = target; o; o = Object.getPrototypeOf(o) as object | null)
		for (const name of Object.getOwnPropertyNames(o))
			if (name.toLowerCase() === 'class_terminate') {
				const hook: unknown = Reflect.get(o, name, target);
				return typeof hook === 'function' ? (hook as () => unknown) : undefined;
			}
	return undefined;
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
	/** Held where references are not counted (a record, JavaScript code): never terminated. */
	escape(): void {
		this.escaped = true;
	}
	terminate(): void {
		if (this.finished || this.escaped || this.refs || this.run !== activity.run) return;
		this.finished = true;
		const hook = terminator(this.target);
		if (hook) Reflect.apply(hook, this.target, []);
		this.releaseFields();
	}
}
