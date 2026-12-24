// A number declared a Double and stored in a Single. VBA stores what narrowing gives before it
// raises error 6, so a handler finds the variable infinite: `rate = roundSingle(x); checkSingle();`.
import { VbaRuntimeError } from 'vba-interpreter/runtime';

let overflowed = false;

/** `value` as a Single, infinite past its range. */
export function roundSingle(value: number): number {
	const single = Math.fround(value);
	overflowed = !Number.isFinite(single) && Number.isFinite(value);
	return single;
}

/** Raises error 6 when the number last rounded was out of range. */
export function checkSingle(): void {
	if (!overflowed) return;
	overflowed = false;
	throw new VbaRuntimeError(6);
}
