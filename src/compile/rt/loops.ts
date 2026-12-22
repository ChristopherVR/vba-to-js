// The Variant `For` loop test, and the `For Each` cursor that holds the Variant it walks. (The
// cursors are the runtime's `ForEachCursor`.)
import { ForEachCursor, VbaRuntimeError, type Value } from 'vba-interpreter/runtime';

/** Generated code says when a jump leaves the loop (`jumped(-1)`), so the range is empty. */
const HELD = { from: { pc: 0 }, to: { pc: 0 } };

/** The cursor of a loop; with `holds`, the Variant that holds the array takes no other value. */
export const each = (
	v: ConstructorParameters<typeof ForEachCursor>[0],
	holds = false,
): ForEachCursor => new ForEachCursor(v, holds ? HELD : undefined);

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
