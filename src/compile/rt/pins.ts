// What the statements in progress borrow, innermost last: arrays locked while an element of theirs
// is passed ByRef (ReDim raises 10, as in Office) and, when objects are counted, the operands a
// statement has already evaluated. An operand is no variable, so nothing counts it: in
// `Take o, Next()`, a Next that empties `o` would drop the last reference to the object on its way
// to Take. Generated code holds it only where a later part of the statement can run code
// (`lower/held.ts`). The end of the statement gives everything back, as does an error.
import {
	Cell,
	EMPTY,
	isHeld,
	release,
	retain,
	type TerminationQueue,
	VbaArray,
	vUdt,
	type MaybePromise,
	type Ref,
	type Udt,
	type Value,
} from 'vba-interpreter/runtime';
import { ElementRef, FieldRef, LazyElementRef } from './addresses';
import { HeldCell, KeptRef } from './held-cell';
import { isRef } from './late-arg';
import { isP } from './promise';

/** Held until the statement ends: a call's object, the record of a field passed ByRef. */
class Lent {
	constructor(readonly value: Value) {}
}

/** The object of a call made for its result: held until the call returns. */
class Receiver extends Lent {}

/**
 * The array of an element given to a Variant parameter: locked also while the arguments after it
 * are evaluated, and the Variant that holds it takes no other value.
 */
class Locked {
	constructor(readonly array: VbaArray) {}
}

/** The array of a ByRef element while its procedure does not run: held, but not locked. */
class Loose {
	constructor(
		readonly array: VbaArray,
		readonly inVariant = false,
	) {}
}

/** An argument whose object was read: its procedure lets go of it once its parameters are bound. */
class Due {
	constructor(readonly value: Value) {}
}

/** An array is locked for a ByRef element; a value is an argument, held until its list is evaluated. */
type Borrow = VbaArray | Locked | Loose | Lent | Due | Value;

const isOperand = (x: Borrow): x is Value =>
	!(
		x instanceof VbaArray ||
		x instanceof Locked ||
		x instanceof Loose ||
		x instanceof Lent ||
		x instanceof Due
	);

/** Whether two values are one object, array or record. */
const same = (a: Value, b: Value): boolean => 'v' in a && 'v' in b && a.v === b.v;

/** What of an argument has to be held: a value, or what a reference to a place depends on. */
export function heldBy(x: Value | Ref): Value | null {
	if (!isRef(x)) return x;
	if (x instanceof HeldCell || x instanceof Cell) return x.get();
	if (x instanceof ElementRef) return { vt: 8192, v: x.array };
	return x instanceof FieldRef ? vUdt(x.record) : null;
}

export class Pins {
	private readonly held: Borrow[] = [];
	/** How many of them are `Due`. */
	private due = 0;

	/** A late-bound call starts its procedure. */
	late = false;

	/** Objects are counted, so the array of a ByRef element is held as well. */
	counting = false;

	get size(): number {
		return this.held.length;
	}

	/**
	 * `a(i)` passed ByRef: the caller raises error 9 for an element that does not exist, and the
	 * array cannot be resized until the statement ends.
	 */
	readonly elem = (
		a: VbaArray,
		indices: readonly number[],
		/** Makes the object of an element of an array declared As New. */
		create?: () => MaybePromise<Value>,
	): Ref => {
		a.offset(indices);
		a.locked++;
		if (this.counting) a.retain();
		this.held.push(a);
		return create ? new LazyElementRef(a, indices, create) : new ElementRef(a, indices);
	};

	/** The same for an element of the array in a Variant, for a parameter that is a Variant. */
	readonly locked = (a: VbaArray, indices: readonly number[]): Ref => {
		const ref = this.elem(a, indices);
		a.held++;
		this.held[this.held.length - 1] = new Locked(a);
		return ref;
	};

	/** The element just referred to, no longer borrowed: a ParamArray looks for it again. */
	readonly kept = (ref: Ref, holder: (() => Value) | null): Ref => {
		const last = this.held.at(-1);
		if (!(ref instanceof ElementRef) || !(last instanceof VbaArray) || last !== ref.array)
			return ref;
		const kept = new KeptRef(ref, holder);
		this.unpin(this.held.length - 1);
		return kept;
	};

	/** What a ParamArray is given for `x`: an element that is still there is borrowed again. */
	readonly standing = <T>(x: T): T | Ref | Value => {
		if (!(x instanceof KeptRef)) return x;
		return x.left() ?? this.elem(x.element.array, x.element.at);
	};

	/** `u.field` passed ByRef, while the record may go. */
	readonly field = (u: Udt, field: string): Ref => {
		this.lend(vUdt(u));
		return new FieldRef(u, field);
	};

	/** Holds what a call works on until the statement ends. */
	readonly lend = (v: Value): Value => {
		if (isHeld(v)) {
			retain(v);
			this.held.push(new Lent(v));
		}
		return v;
	};

	/**
	 * An array made for a ByVal Variant: the statement holds it, as it does an object, and the
	 * procedure gets a copy. One without objects is the parameter's alone.
	 */
	readonly array = (v: Value): Value => {
		if (v.vt !== 8192 || !v.v.data.some(isHeld)) return v;
		const own: Value = { vt: 8192, v: v.v.shallowCopy() };
		this.lend(v);
		return own;
	};

	/** What a call takes of what was held until the statement ends: `v`. */
	readonly unlend = (v: Value): Value => {
		for (let i = this.held.length - 1; i >= 0; i--) {
			const x = this.held[i];
			if (!(x instanceof Lent) || x instanceof Receiver || !same(x.value, v)) continue;
			this.held.splice(i, 1);
			release(v);
			break;
		}
		return v;
	};

	/** An object a call returned, held until the statement ends when something else holds it too. */
	readonly keep = <T>(v: T): T => {
		const { queue } = this;
		const x = v as Value;
		if (x.vt === 9 && queue) {
			// It takes its place among the temporaries of the statement anew.
			queue.rank(x, 1);
			if ((x.v as { shared?: boolean } | null)?.shared) this.lend(x);
		}
		return v;
	};

	/** Holds what a call is made on until `returned`. */
	readonly receiver = (v: Value): Value => {
		retain(v);
		this.held.push(new Receiver(v));
		return v;
	};

	/** The innermost such call gave `result`. */
	readonly returned = <T>(result: T): T => {
		for (let i = this.held.length - 1; i >= 0; i--) {
			const x = this.held[i];
			if (!(x instanceof Receiver)) continue;
			this.held.splice(i, 1);
			release(x.value);
			break;
		}
		return result;
	};

	/** Arrays held for a ParamArray. */
	private readonly rest = new WeakSet<object>();

	/**
	 * Holds an argument until `taken`, or an element of a ParamArray (`rest`). A reference to a
	 * variable is held by the variable.
	 */
	readonly argument = <T extends Value | Ref>(x: T, rest = false): T => {
		const v = heldBy(x) ?? EMPTY;
		if (rest && v.vt === 8192) this.rest.add(v.v);
		retain(v);
		this.held.push(v);
		return x;
	};

	/** The list is evaluated, `last` being its last argument: its `n` held ones are given back. */
	readonly taken = <T>(last: T, n: number): T => {
		for (let i = this.held.length - 1; n > 0 && i >= 0; i--) {
			const x = this.held[i] as Borrow;
			if (!isOperand(x)) continue;
			this.held.splice(i, 1);
			release(x);
			n--;
		}
		return last;
	};

	/** As `taken`, the held arguments going with the call: the procedure lets go of them. */
	readonly handed = <T>(last: T, n: number): T => {
		for (let i = this.held.length - 1; n > 0 && i >= 0; i--) {
			const x = this.held[i] as Borrow;
			if (!isOperand(x)) continue;
			this.held[i] = new Due(x);
			this.due++;
			n--;
		}
		return last;
	};

	/** A procedure has its arguments: what was held for them goes at its first statement's end. */
	readonly bound = (): void => {
		for (let i = this.held.length - 1; this.due > 0 && i >= 0; i--) {
			const x = this.held[i];
			if (!(x instanceof Due)) continue;
			this.held.splice(i, 1);
			this.due--;
			release(x.value);
		}
	};

	/**
	 * Holds the arguments of a late-bound call, and the object `me` it is made on, while `ask` reads
	 * the ones that may answer later. `call` starts the procedure.
	 */
	whileAsked<A, R>(
		args: Iterable<Value | Ref>,
		me: Value | null,
		ask: () => MaybePromise<A>,
		call: (given: A) => MaybePromise<R>,
	): MaybePromise<R> {
		const mine: Value[] = [];
		const keep = (v: Value): void => {
			if (!isHeld(v)) return;
			retain(v);
			mine.push(v);
		};
		for (const a of args) {
			const v = heldBy(a);
			if (v) keep(v);
		}
		if (me) keep(me);
		const drop = (): void => {
			for (const v of mine.splice(0)) release(v);
		};
		const failed = (e: unknown): never => {
			drop();
			throw e;
		};
		const start = (given: A): MaybePromise<R> => {
			for (const v of mine.splice(0)) {
				this.held.push(new Due(v));
				this.due++;
			}
			try {
				return call(given);
			} finally {
				// What the procedure did not take itself: it ended before it had its parameters.
				if (this.due > 0) this.bound();
			}
		};
		let given: MaybePromise<A>;
		try {
			given = ask();
		} catch (e) {
			return failed(e);
		}
		return isP(given) ? given.then(start, failed) : start(given);
	}

	/** Unlocks the arrays locked since `mark` while an argument runs code; answers which. */
	readonly loosen = (mark: number, all = false): readonly number[] | null => {
		let loose: number[] | null = null;
		for (let i = mark; i < this.held.length; i++) {
			const x = this.held[i];
			if (all && x instanceof Locked) this.held[i] = this.unlocked(x, true);
			else if (x instanceof VbaArray) {
				x.locked = Math.max(0, x.locked - 1);
				this.held[i] = new Loose(x);
			} else continue;
			(loose ??= []).push(i);
		}
		return loose;
	};

	/** Locks them again: the argument came to `value`. */
	readonly relock = <T>(loose: readonly number[] | null, value: T): T => {
		for (const i of loose ?? []) {
			const x = this.held[i];
			if (!(x instanceof Loose)) continue;
			x.array.locked++;
			if (x.inVariant) x.array.held++;
			this.held[i] = x.inVariant ? new Locked(x.array) : x.array;
		}
		return value;
	};

	/** A call ended with `result`: the arrays locked for it are free, though held until the end. */
	readonly called = <T>(mark: number, result: T): T => {
		this.loosen(mark);
		for (let i = mark; i < this.held.length; i++) {
			const x = this.held[i];
			if (x instanceof Locked) this.held[i] = this.unlocked(x);
		}
		return result;
	};

	private unlocked({ array }: Locked, inVariant = false): Loose {
		array.held--;
		array.locked = Math.max(0, array.locked - 1);
		return new Loose(array, inVariant);
	}

	/** The objects that wait for the end of a statement. */
	queue: TerminationQueue<unknown> | null = null;

	/**
	 * Arguments are still held, so a later one failed: what is in an array among them ends after the
	 * argument that follows it (conformance case failed_arguments), but not in a ParamArray.
	 */
	private failedList(queue: TerminationQueue<unknown>, mark: number): void {
		const given = this.held.slice(mark).filter(isOperand);
		given.forEach((v, i) => {
			const next = given[i + 1];
			if (v.vt === 8192 && next && !this.rest.has(v.v)) queue.follow(v.v.data, [next]);
		});
	}

	/** Gives back what was borrowed since `mark`. */
	readonly unpin = (mark: number): void => {
		if (this.queue && this.queue.size > 0) this.failedList(this.queue, mark);
		while (this.held.length > mark) {
			const last = this.held.pop() as Borrow;
			const x = last instanceof Locked ? this.unlocked(last) : last;
			if (x instanceof VbaArray) {
				x.locked = Math.max(0, x.locked - 1);
				if (this.counting) x.release();
			} else if (x instanceof Loose) {
				if (this.counting) x.array.release();
			} else if (x instanceof Due) {
				this.due--;
				release(x.value);
			} else release(x instanceof Lent ? x.value : x);
		}
	};
}
