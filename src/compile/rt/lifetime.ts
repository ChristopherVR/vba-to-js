// Object lifetimes for Class_Terminate ([MS-VBAL] 5.2.4.3.2), on the runtime's reference counting
// (`retain`, `release`, `escape`, `TerminationQueue`). Generated code counts the references its
// variables hold (`sw` on every store of something that can be an object), releases a procedure's
// locals in reverse order when it leaves, and collects at the end of each statement the objects
// whose count reached zero: their Class_Terminate runs then, with errors in it dropped and Err left
// as the interrupted code had it. All of it is generated only when some class has a Terminate, and
// only into procedures that can touch an object, so other code pays nothing.
//
// Pins keep what a call borrows alive for the statement that makes it: an array whose element is
// passed ByRef is locked (ReDim raises 10, as in Office), and a temporary object passed ByRef is
// held. They do not depend on lifetimes.
import { isTrappable } from 'vba-interpreter/exec';
import {
	elemRef,
	escape,
	release,
	retain,
	tempRef,
	VbaArray,
	type ErrObject,
	type MaybePromise,
	type Ref,
	type Value,
} from 'vba-interpreter/runtime';
import type { RunSlot } from './guard';
import { isP } from './promise';

/** An object whose Class_Terminate may be due: it checks its count again before running it. */
export interface Terminable {
	terminate(): MaybePromise<void>;
}

const NOTHING: Value = { vt: 9, v: null };

export class Lifetimes {
	constructor(
		/** Some class has a Class_Terminate: objects are counted and queued. */
		readonly on: boolean,
		private readonly slot: RunSlot,
		private readonly err: ErrObject,
	) {}

	/** An object whose last counted reference went (or a new one nobody holds yet). */
	queue(o: Terminable): void {
		if (this.on) this.slot.q.push(o, this.slot.g.depth);
	}

	/** A counted store: retains what is stored, releases what it replaces. */
	readonly sw = (next: Value, old: Value): Value => {
		if (next.vt === 9) retain(next);
		if (old.vt === 9) release(old);
		return next;
	};

	/** A With block's subject: held until the block ends (or the procedure, after Exit or GoTo). */
	readonly ws = (next: Value, old: Value | null | undefined): Value => {
		if (next.vt === 9) retain(next);
		if (old && old.vt === 9) release(old);
		return next;
	};

	/** A ByVal parameter (or `Me`) the procedure holds for its activation. */
	readonly hd = (v: Value): Value => {
		if (v.vt === 9) retain(v);
		return v;
	};

	/** Releases a variable that goes away: its object, or every element of its array. */
	readonly rl = (v: Value | VbaArray | null | undefined): null => {
		if (v instanceof VbaArray) v.releaseAll();
		else if (v && v.vt === 9) release(v);
		return null;
	};

	/** A value stored where references are not counted (a UDT field): never terminated early. */
	readonly esc = (v: Value): Value => {
		escape(v);
		return v;
	};

	/**
	 * Runs Class_Terminate of the objects due at the end of a statement of a frame at `depth` that
	 * began at queue position `since`.
	 */
	readonly gc = (depth: number, since: number): MaybePromise<void> => {
		const due = this.slot.q.take(depth, since);
		return due.length === 0 ? undefined : this.terminate(due, 0);
	};

	/** On an error leaving a procedure: its locals terminate before a caller's handler runs. */
	readonly gcErr = (e: unknown, depth: number, since: number): MaybePromise<void> =>
		isTrappable(e) ? this.gc(depth, since) : undefined;

	/** Everything still queued when a run ends. */
	async drain(): Promise<void> {
		for (let rounds = 0; this.slot.q.size > 0; rounds++) {
			const r = this.gc(0, 0);
			if (isP(r)) await this.slot.park(r);
			if (rounds > 1_000_000) break;
		}
	}

	private terminate(due: readonly Terminable[], from: number): MaybePromise<void> {
		for (let i = from; i < due.length; i++) {
			const restore = this.err.save();
			let r: MaybePromise<void>;
			try {
				r = (due[i] as Terminable).terminate();
			} catch (e) {
				swallow(restore, e);
				continue;
			}
			if (isP(r)) {
				return r.then(
					() => this.terminate(due, i + 1),
					(e: unknown) => {
						swallow(restore, e);
						return this.terminate(due, i + 1);
					},
				);
			}
		}
		return undefined;
	}
}

/** An error that leaves Class_Terminate is dropped; Stop, End and aborts still end the run. */
function swallow(restore: () => void, e: unknown): void {
	if (!isTrappable(e)) throw e;
	restore();
}

/** The borrows of the statements in progress, innermost last. */
export class Pins {
	private readonly held: (VbaArray | Value)[] = [];

	get size(): number {
		return this.held.length;
	}

	/** `a(i)` passed ByRef: the array cannot be resized until the statement ends. */
	readonly elem = (a: VbaArray, indices: readonly number[]): Ref => {
		a.locked++;
		this.held.push(a);
		return elemRef(a, indices);
	};

	/** A temporary object passed ByRef: held until the statement ends. */
	readonly temp = (v: Value): Ref => {
		if (v.vt === 9) {
			retain(v);
			this.held.push(v);
		}
		return tempRef(v);
	};

	/** Gives back what was borrowed since `mark`. */
	readonly unpin = (mark: number): void => {
		while (this.held.length > mark) {
			const x = this.held.pop() as VbaArray | Value;
			if (x instanceof VbaArray) x.locked = Math.max(0, x.locked - 1);
			else release(x);
		}
	};
}

/** Releases the objects an instance's fields hold (after its Class_Terminate). */
export function releaseFields(fields: Record<string, unknown>): void {
	for (const key of Object.keys(fields)) {
		const x = fields[key];
		if (x instanceof VbaArray) x.releaseAll();
		else if (isObjectValue(x)) {
			fields[key] = NOTHING;
			release(x);
		}
	}
}

const isObjectValue = (x: unknown): x is Value =>
	typeof x === 'object' && x !== null && (x as { vt?: unknown }).vt === 9;
