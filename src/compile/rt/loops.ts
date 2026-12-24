// The Variant `For` loop test, and the `For Each` cursor that holds the Variant it walks. (The
// cursors are the runtime's `ForEachCursor`.)
import {
	ForEachCursor,
	isDate,
	letAs,
	toBool,
	VbaRuntimeError,
	type VbaSession,
	type Value,
	type VbaArray,
} from 'vba-interpreter/runtime';

/**
 * The cursor of an array a Variant holds, which takes no other value inside the loop. Generated
 * code says when a jump leaves the loop (`jumped(-1)`) and when one goes back into it (`jumped(0)`).
 */
class LockingCursor extends ForEachCursor {
	private locking = false;
	private ended = false;

	constructor(
		source: Value,
		private readonly walked: VbaArray,
	) {
		super(source);
		this.lock(true);
		const end = this.close;
		this.close = () => {
			this.lock(false);
			this.ended = true;
			end();
		};
	}

	override jumped(pc: number): void {
		if (!this.ended) this.lock(pc >= 0);
	}

	private lock(on: boolean): void {
		if (on === this.locking) return;
		this.locking = on;
		this.walked.held += on ? 1 : -1;
	}
}

/**
 * The cursor of a loop; with `holds`, the Variant that holds the array takes no other value. With
 * `object`, for a variable declared as an object, a value to walk that is none is error 424, not 13.
 * `broken` stands for the loop meanwhile.
 */
export function each(
	v: Value | VbaArray,
	holds = false,
	object = false,
	broken?: BrokenCursor,
): ForEachCursor {
	try {
		return started(v, holds, object);
	} catch (e) {
		if (broken && e instanceof VbaRuntimeError && e.number === 92) broken.keeps = true;
		throw e;
	}
}

/** The cursor of a loop that did not start; `keeps` when an unallocated array is why. */
export type BrokenCursor = ForEachCursor & { keeps?: boolean; code?: number };

/** The variable of the loop is one of another type: error 13, and again at the Next. */
export function refuseElements(broken?: BrokenCursor): never {
	if (broken) Object.assign(broken, { keeps: true, code: 13 });
	throw new VbaRuntimeError(13);
}

function started(v: Value | VbaArray, holds: boolean, object: boolean): ForEachCursor {
	if (!('vt' in v)) return new ForEachCursor(v);
	if (v.vt === 9 && v.v === null) throw new VbaRuntimeError(424);
	if (object && v.vt < 8192 && v.vt !== 9) throw new VbaRuntimeError(424);
	if (v.vt < 2) throw new VbaRuntimeError(13);
	return holds && v.vt === 8192 ? new LockingCursor(v, v.v) : new ForEachCursor(v);
}

/** What a failed start leaves: the body runs once, then its Next, which raises error `code`. */
export function brokenEach(): BrokenCursor {
	const cursor: BrokenCursor = ForEachCursor.broken();
	let ran = false;
	cursor.next = () => {
		if (ran) return false;
		return (ran = true);
	};
	return cursor;
}

/**
 * The test of a `For` loop over Variants: is `counter` still within `end`, given the sign of
 * `step`? A Null counter or end is error 94, but ends the loop in plain Basic.
 */
export function forContinues(
	cmp: (a: Value, b: Value, mode: number) => number | null,
	counter: Value,
	end: Value,
	stepSign: number,
	basic = false,
): boolean {
	const c = cmp(counter, end, 2);
	if (c === null) {
		if (basic) return false;
		throw new VbaRuntimeError(94);
	}
	return stepSign >= 0 ? c <= 0 : c >= 0;
}

/** How wide each type is as the bound of a Variant counter, and what the loop counts in. */
const COUNTED: Readonly<Record<number, number>> = {
	0: 17,
	2: 2,
	3: 3,
	4: 5,
	5: 5,
	6: 6,
	7: 7,
	8: 5,
	11: 2,
	14: 14,
	17: 17,
	20: 20,
};
const WIDER: readonly number[] = [17, 2, 3, 20, 5, 6, 7, 14];

/**
 * The type a `For` loop with a Variant counter counts in: the widest of its bounds, a Single or a
 * String as a Double. A Decimal start with any other end counts in Dates, as Excel does.
 */
export function forType(start: Value, end: Value, step: Value | null): number {
	const [first, last, by] = [start, end, step].map((v) => {
		if (!v) return 17;
		const vt = COUNTED[v.vt];
		if (vt === undefined) throw new VbaRuntimeError(v.vt === 1 ? 94 : 13);
		return vt;
	}) as [number, number, number];
	const wider = (a: number, b: number): number => (WIDER.indexOf(a) >= WIDER.indexOf(b) ? a : b);
	return wider(first === 14 && last !== 14 ? 7 : wider(first, last), by);
}

/** A bound of such a loop in its type. Text is a date only when it reads as one: "1" does not. */
export function forBound(vt: number, v: Value, session: VbaSession): Value {
	if (vt === 7 && v.vt === 8 && !toBool(isDate(v, session), session)) throw new VbaRuntimeError(13);
	return letAs(vt, v, session);
}
