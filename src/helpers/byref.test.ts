import { describe, expect, it } from 'vitest';
import {
	ArrayOf,
	convertedRef,
	newArray,
	ReDim,
	ref,
	refIndex,
	refItem,
	withArrayRefs,
} from './index';

import type { Ref } from './index';

describe('what a call lends its ByRef parameters', () => {
	it('gives a variable of another type its value when the call returns', () => {
		const list = ArrayOf('7', 2);
		withArrayRefs(() => {
			const n: Ref<number> = convertedRef(refIndex(list, 0), 'Long');
			expect(n.value).toBe(7);
			n.value += 1;
			expect(list[0]).toBe('7');
		});
		expect(list[0]).toBe(8);
	});

	it('leaves the variable as it was when the call fails', () => {
		const list = ArrayOf('7');
		expect(() =>
			withArrayRefs(() => {
				convertedRef(refIndex(list, 0), 'Long').value = 9;
				throw new Error('failed');
			}),
		).toThrow('failed');
		expect(list[0]).toBe('7');
	});

	it('passes a variable of the same type itself', () => {
		const list = newArray('Long', 2);
		withArrayRefs(() => {
			convertedRef(refItem(list, 1), 'Long').value = 3;
			expect(list[1]).toBe(3);
		});
	});

	it('refuses a value the parameter cannot take', () => {
		const list = ArrayOf('x');
		expect(() => withArrayRefs(() => convertedRef(refIndex(list, 0), 'Long'))).toThrow(
			'Type mismatch',
		);
		expect(() => withArrayRefs(() => convertedRef(ref(5), 'Object'))).toThrow('Object required');
	});

	it('keeps an array from being resized while an element is lent', () => {
		const list = newArray('Long');
		ReDim(list, 2);
		expect(() =>
			withArrayRefs(() => {
				refItem(list, 1);
				ReDim(list, 5);
			}),
		).toThrow('This array is fixed or temporarily locked');
		ReDim(list, 5);
		expect(list.length).toBe(6);
	});
});
