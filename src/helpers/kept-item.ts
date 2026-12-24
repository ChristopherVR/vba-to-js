// `Show vs(1), Reset()` with a ParamArray: it stands for the element, which holds nothing once a
// later argument has erased the array.
import { arrayStore } from './array-store';
import { elementRef } from './types';
import type { Variant } from './values';

/** The element of an array of Variants, or Empty when the array has it no more. */
export function keptItem(array: Variant[], ...indices: number[]): Variant {
	try {
		arrayStore(array)?.offset(indices);
	} catch {
		return undefined;
	}
	return elementRef(array, indices).value;
}
