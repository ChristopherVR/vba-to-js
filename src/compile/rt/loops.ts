// The Variant `For` loop test, and the `For Each` cursor that holds the Variant it walks. (The
// cursors are the runtime's `ForEachCursor`.)
import { ForEachCursor, VbaRuntimeError, type Value, type VbaArray } from 'vba-interpreter/runtime';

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

/** The cursor of a loop; with `holds`, the Variant that holds the array takes no other value. */
export const each = (v: Value | VbaArray, holds = false): ForEachCursor =>
	holds && 'vt' in v && v.vt === 8192 ? new LockingCursor(v, v.v) : new ForEachCursor(v);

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
