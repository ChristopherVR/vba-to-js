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
	VbaArray,
	vUdt,
	type Ref,
	type Udt,
	type Value,
} from 'vba-interpreter/runtime';
import { ElementRef, FieldRef } from './addresses';
import { HeldCell } from './held-cell';
import { isRef } from './late-arg';

/** Held until the statement ends: a call's object, the record of a field passed ByRef. */
class Lent {
	constructor(readonly value: Value) {}
}

/** The array of a ByRef element while its procedure does not run: held, but not locked. */
class Loose {
	constructor(readonly array: VbaArray) {}
}

/** An array is locked for a ByRef element; a value is an argument, held until its list is evaluated. */
type Borrow = VbaArray | Loose | Lent | Value;

export class Pins {
	private readonly held: Borrow[] = [];

	/** Objects are counted, so the array of a ByRef element is held as well. */
	counting = false;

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
		if (this.counting) a.retain();
		this.held.push(a);
		return new ElementRef(a, indices);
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

	/** The base of an index whose arguments hold nothing: only an object's member can run code. */
	readonly base = (v: Value): Value => (v.vt === 9 ? this.lend(v) : v);

	/** Holds an argument until `taken`. A reference to a variable is held by the variable. */
	readonly argument = <T extends Value | Ref>(x: T): T => {
		let v: Value = EMPTY;
		if (x instanceof HeldCell || x instanceof Cell) v = x.get();
		else if (!isRef(x)) v = x;
		retain(v);
		this.held.push(v);
		return x;
	};

	/** The list is evaluated, `last` being its last argument: its `n` held ones are given back. */
	readonly taken = <T>(last: T, n: number): T => {
		for (let i = this.held.length - 1; n > 0 && i >= 0; i--) {
			const x = this.held[i] as Borrow;
			if (x instanceof VbaArray || x instanceof Loose || x instanceof Lent) continue;
			this.held.splice(i, 1);
			release(x);
			n--;
		}
		return last;
	};

	/** Unlocks the arrays locked since `mark` while an argument runs code; answers which. */
	readonly loosen = (mark: number): readonly number[] | null => {
		let loose: number[] | null = null;
		for (let i = mark; i < this.held.length; i++) {
			const x = this.held[i];
			if (!(x instanceof VbaArray)) continue;
			x.locked = Math.max(0, x.locked - 1);
			this.held[i] = new Loose(x);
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
			this.held[i] = x.array;
		}
		return value;
	};

	/** A call ended with `result`: the arrays locked for it are free, though held until the end. */
	readonly called = <T>(mark: number, result: T): T => {
		this.loosen(mark);
		return result;
	};

	/** Gives back what was borrowed since `mark`. */
	readonly unpin = (mark: number): void => {
		while (this.held.length > mark) {
			const x = this.held.pop() as Borrow;
			if (x instanceof VbaArray) {
				x.locked = Math.max(0, x.locked - 1);
				if (this.counting) x.release();
			} else if (x instanceof Loose) {
				if (this.counting) x.array.release();
			} else release(x instanceof Lent ? x.value : x);
		}
	};
}
