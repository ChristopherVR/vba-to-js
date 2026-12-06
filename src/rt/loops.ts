// The Variant `For` loop test. (`For Each` cursors are the runtime's `ForEachCursor`.)
import { VbaRuntimeError, type Value } from 'vba-interpreter/runtime';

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
