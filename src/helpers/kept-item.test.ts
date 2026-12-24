import { expect, it } from 'vitest';
import { Erase, newArray } from './arrays';
import { keptItem } from './kept-item';
import type { Variant } from './values';

it('gives an element, or Empty once the array is erased', () => {
	const list: Variant[] = newArray('Variant', 2);
	list[1] = 7;
	expect(keptItem(list, 1)).toBe(7);
	Erase(list);
	expect(keptItem(list, 5)).toBeUndefined();
});
