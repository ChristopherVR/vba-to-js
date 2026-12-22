// Object lifetimes for Class_Terminate ([MS-VBAL] 5.2.4.3.2), on the runtime's reference counting
// (`retain`, `release`, `escape`, `TerminationQueue`). Generated code counts the references its
// variables hold (`sw` on every store of something that can be an object), releases a procedure's
// locals in reverse order when it leaves, and collects at the end of each statement the objects
// whose count reached zero: their Class_Terminate runs then, with errors in it dropped and Err left
// as the interrupted code had it. All of it is generated only when some class has a Terminate, and
// only into procedures that can touch an object, so other code pays nothing.
//
// Pins keep what a call borrows for the statement that makes it: an array whose element is passed
// ByRef is locked (ReDim raises 10, as in Office). They do not depend on lifetimes. The temporary
// objects a call is given are held by the activation that takes them (`hold`), so an error that
// leaves it releases them before the caller's handler runs.
import { isTrappable } from 'vba-interpreter/exec';
import {
	collectTerminations,
	escape,
	release,
	retain,
	tempRef,
	VbaArray,
	VbaRuntimeError,
	ForEachCursor,
	type ErrObject,
	type MaybePromise,
	type Ref,
	type Value,
} from 'vba-interpreter/runtime';
import { ElementRef } from './addresses';
import { EventSlot } from './events';
import { isRef } from './late-arg';
import type { RunSlot } from './guard';
import { ParamArray } from './param-array';
import { isP } from './promise';

/** An object whose Class_Terminate may be due: it checks its count again before running it. */
export interface Terminable {
	terminate(): MaybePromise<void>;
}

const NOTHING: Value = { vt: 9, v: null };

/** A store into a Variant: the array a For Each walks stays in it until the loop ends. */
export const hs = (next: Value, old: Value): Value => {
	if (old.vt === 8192 && old.v.held > 0) throw new VbaRuntimeError(10);
	return next;
};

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
		else if (old.vt === 8192) hs(next, old);
		return next;
	};

	/** A With block's subject: held until the block ends (or the procedure, after Exit or GoTo). */
	readonly ws = (next: Value, old: Value | null | undefined): Value => {
		if (next.vt === 9) retain(next);
		if (old && old.vt === 9) release(old);
		return next;
	};

	/** `Me`: held for its activation. */
	readonly hd = (v: Value): Value => {
		if (v.vt === 9) retain(v);
		return v;
	};

	/** A cell for an expression passed ByRef to a parameter that can hold an object. */
	readonly tmpO = (v: Value): Ref => new HeldCell(v);

	/**
	 * What an activation holds of its object arguments: its own copy of each value and, until it
	 * is over, what its caller passed, whatever the parameters are set to.
	 */
	readonly hold = (...params: (Value | Ref | undefined)[]): Held | null => {
		let held: Held | null = null;
		for (const p of params) {
			if (p === undefined) continue;
			if (!isRef(p)) {
				if (p.vt === 8192 && p.v instanceof ParamArray)
					for (const v of p.v.plain()) (held ??= new Held()).keep(v);
				if (p.vt !== 9) continue;
				(held ??= new Held()).keep(p);
				retain(p);
			} else if (p instanceof HeldCell && p.adopt()) {
				(held ??= new Held()).cells.push(p);
				held.keep(p.get());
			}
		}
		return held;
	};

	/** Releases what a ByRef parameter's temporary holds, when it is this activation's. */
	readonly rlArg = (held: Held | null, p: unknown): void => {
		if (p instanceof HeldCell && held?.cells.includes(p)) release(p.get());
	};

	/** Releases a variable that goes away: its object, its array's elements, a loop's cursor. */
	readonly rl = (
		v: Value | VbaArray | HeldCell | Held | ForEachCursor | null | undefined,
	): null => {
		if (v instanceof VbaArray) v.releaseAll();
		else if (v instanceof HeldCell) release(v.get());
		else if (v instanceof Held) v.release();
		else if (v instanceof ForEachCursor) v.close();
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

	/**
	 * On an error leaving a procedure: its locals terminate before a caller's handler runs. The
	 * activation is over then, so what the terminated objects held in turn goes with the caller's
	 * statement.
	 */
	readonly gcErr = (e: unknown, depth: number, since: number): MaybePromise<void> => {
		if (!isTrappable(e) || this.slot.q.size === 0) return undefined;
		this.slot.g.depth = depth - 1;
		return this.gc(depth, since);
	};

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

/**
 * The storage of a ByRef argument that names no variable. It counts the reference it holds once an
 * activation adopts it: a call that never starts holds nothing.
 */
export class HeldCell implements Ref {
	private readonly cell: Ref;
	private counts = false;
	constructor(value: Value) {
		this.cell = tempRef(value);
	}
	/** True for the first activation that takes it; the ones it passes it on to borrow it. */
	adopt(): boolean {
		if (this.counts) return false;
		this.counts = true;
		retain(this.cell.get());
		return true;
	}
	readonly get = (): Value => this.cell.get();
	readonly set = (next: Value): void => {
		const old = this.cell.get();
		if (this.counts) retain(next);
		this.cell.set(next);
		if (this.counts) release(old);
	};
}

/** The temporaries an activation holds for its caller. */
class Held {
	readonly cells: HeldCell[] = [];
	private readonly values: Value[] = [];
	keep(v: Value): void {
		if (v.vt !== 9) return;
		retain(v);
		this.values.push(v);
	}
	release(): void {
		for (const v of this.values) release(v);
	}
}

/** The borrows of the statements in progress, innermost last. */
export class Pins {
	private readonly held: VbaArray[] = [];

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

	/** Gives back what was borrowed since `mark`. */
	readonly unpin = (mark: number): void => {
		while (this.held.length > mark) {
			const a = this.held.pop() as VbaArray;
			a.locked = Math.max(0, a.locked - 1);
		}
	};
}

/**
 * Releases the objects an instance's fields hold (after its Class_Terminate) and disconnects its
 * `WithEvents` variables, so an event raised later finds no handler of it.
 */
export function releaseFields(fields: Record<string, unknown>): void {
	for (const key of Object.keys(fields)) {
		const x = fields[key];
		if (x instanceof VbaArray) x.releaseAll();
		else if (x instanceof EventSlot) x.unbind();
		else if (isObjectValue(x)) {
			fields[key] = NOTHING;
			release(x);
		}
	}
}

const isObjectValue = (x: unknown): x is Value =>
	typeof x === 'object' && x !== null && (x as { vt?: unknown }).vt === 9;
