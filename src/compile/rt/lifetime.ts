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
	collectTerminations,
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
import { ElementRef } from './addresses';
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

	/** The procedure's own cell for an omitted Optional ByRef parameter. */
	readonly own = (v: Value): Ref => new HeldCell(v);

	/** Releases a variable that goes away: its object, or every element of its array. */
	readonly rl = (v: Value | VbaArray | HeldCell | null | undefined): null => {
		if (v instanceof VbaArray) v.releaseAll();
		else if (v instanceof HeldCell) release(v.get());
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
	 * began at queue position `since`: the runtime's shared loop, so errors in a Terminate are dropped
	 * with Err restored, while Stop, End and aborts still end the run.
	 */
	readonly gc = (depth: number, since: number): MaybePromise<void> =>
		collectTerminations(this.slot.q, depth, since, this.err, terminate, escapesTerminate);

	/**
	 * Ends the test of a statement's header: gives back what it borrowed since `pins`, and in a
	 * procedure that counts objects collects as `gc` does, before the body runs.
	 */
	readonly hdr = <T>(value: T, pins: number, depth?: number, since = 0): MaybePromise<T> => {
		this.slot.pins.unpin(pins);
		if (depth === undefined || this.slot.q.size === 0) return value;
		const r = this.gc(depth, since);
		return isP(r) ? r.then(() => value) : value;
	};

	/** On an error leaving a procedure: its locals terminate before a caller's handler runs. */
	readonly gcErr = (e: unknown, depth: number, since: number): MaybePromise<void> =>
		isTrappable(e) ? this.gc(depth, since) : undefined;

	/** Everything still queued when a run ends (synchronous unless a Class_Terminate waits). */
	drain(rounds = 0): MaybePromise<void> {
		for (; this.slot.q.size > 0 && rounds <= 1_000_000; rounds++) {
			const r = this.gc(0, 0);
			if (isP(r)) return this.slot.park(r).then(() => this.drain(rounds + 1));
		}
		return undefined;
	}
}

const terminate = (o: Terminable): MaybePromise<void> => o.terminate();
/** What leaves Class_Terminate instead of being dropped: Stop, End and aborts. */
const escapesTerminate = (e: unknown): boolean => !isTrappable(e);

/** The storage of a ByRef argument that names no variable: it counts the reference it holds. */
class HeldCell implements Ref {
	private readonly cell: Ref;
	constructor(value: Value) {
		retain(value);
		this.cell = tempRef(value);
	}
	readonly get = (): Value => this.cell.get();
	readonly set = (next: Value): void => {
		const old = this.cell.get();
		retain(next);
		this.cell.set(next);
		release(old);
	};
}

/** The borrows of the statements in progress, innermost last. */
export class Pins {
	private readonly held: (VbaArray | Value | HeldCell)[] = [];

	get size(): number {
		return this.held.length;
	}

	/**
	 * `a(i)` passed ByRef: the caller raises error 9 for an element that does not exist, and the
	 * array cannot be resized until the statement ends.
	 */
	readonly elem = (a: VbaArray, indices: readonly number[]): Ref => {
		a.offset(indices);
		a.locked++;
		this.held.push(a);
		return new ElementRef(a, indices);
	};

	/**
	 * An expression passed ByRef: its value and what the callee stores in its place are held until
	 * the statement ends.
	 */
	readonly temp = (v: Value): Ref => {
		const cell = new HeldCell(v);
		this.held.push(cell);
		if (v.vt === 9) {
			retain(v);
			this.held.push(v);
		}
		return cell;
	};

	/** A temporary object passed ByVal: held until the statement ends. */
	readonly value = (v: Value): Value => {
		if (v.vt === 9) {
			retain(v);
			this.held.push(v);
		}
		return v;
	};

	/** Gives back what was borrowed since `mark`. */
	readonly unpin = (mark: number): void => {
		while (this.held.length > mark) {
			const x = this.held.pop() as VbaArray | Value | HeldCell;
			if (x instanceof VbaArray) x.locked = Math.max(0, x.locked - 1);
			else if (x instanceof HeldCell) release(x.get());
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
