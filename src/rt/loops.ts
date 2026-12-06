// `For Each` cursors and the Variant `For` loop test. A cursor walks an array (locking it, as VBA
// does, so ReDim inside the loop raises error 10) or an object's enumeration, which may be
// asynchronous; `next()` answers synchronously for arrays and sync enumerables.
import {
	enumerateObject,
	VbaArray,
	VbaRuntimeError,
	type MaybePromise,
	type Value,
} from 'vba-interpreter/runtime';
import { isP, objectOf } from './objects';

export class ForEachCursor {
	/** The current element, valid after `next()` answered true. */
	cur: Value = { vt: 0 };
	/**
	 * A loop whose start failed under On Error Resume Next: Office resumes in the body once, without
	 * assigning the element, and the loop ends at its Next. `broken()` builds one.
	 */
	broken = false;
	private index = 0;
	private iterator: Iterator<Value> | AsyncIterator<Value> | undefined;
	private readonly array: VbaArray | undefined;

	/** The cursor a failed For Each start leaves behind: one pass of the body, then the end. */
	static broken(): ForEachCursor {
		const c = new ForEachCursor(new VbaArray(12, [{ lo: 0, hi: 0 }]));
		c.close();
		c.broken = true;
		return c;
	}

	constructor(source: Value | VbaArray) {
		if (source instanceof VbaArray) this.array = source;
		else if (source.vt === 8192) this.array = source.v;
		else if (source.vt === 9) {
			const items = enumerateObject(objectOf(source));
			this.iterator =
				Symbol.asyncIterator in items
					? (items as AsyncIterable<Value>)[Symbol.asyncIterator]()
					: (items as Iterable<Value>)[Symbol.iterator]();
		} else throw new VbaRuntimeError(source.vt === 0 ? 424 : 13);
		// For Each over an unallocated dynamic array: "For loop not initialized".
		if (this.array?.rank === 0) throw new VbaRuntimeError(92);
		if (this.array) this.array.locked++;
	}

	/** Moves to the next element; false at the end. */
	readonly next = (): MaybePromise<boolean> => {
		if (this.array) {
			const data = this.array.values();
			if (this.index >= data.length) return false;
			this.cur = data[this.index++] as Value;
			return true;
		}
		const r = (this.iterator as Iterator<Value> | AsyncIterator<Value>).next();
		return isP(r) ? r.then((x) => this.take(x)) : this.take(r as IteratorResult<Value>);
	};

	/** Releases the array lock (called from a `finally`). */
	readonly close = (): void => {
		if (this.array && this.array.locked > 0) this.array.locked--;
		if (!this.array) void this.iterator?.return?.();
	};

	private take(r: IteratorResult<Value>): boolean {
		if (r.done) return false;
		this.cur = r.value;
		return true;
	}
}

/**
 * The test of a `For` loop over Variants: is `counter` still within `end`, given the sign of
 * `step`? `cmp` is the runtime comparison (null for Null, which ends the loop as VBA's error 94
 * would have been raised when the loop started).
 */
export function forContinues(
	cmp: (a: Value, b: Value, mode: number) => number | null,
	counter: Value,
	end: Value,
	stepSign: number,
): boolean {
	const c = cmp(counter, end, 2);
	if (c === null) throw new VbaRuntimeError(94);
	return stepSign >= 0 ? c <= 0 : c >= 0;
}
