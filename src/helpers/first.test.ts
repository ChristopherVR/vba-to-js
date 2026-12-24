import { describe, expect, it } from 'vitest';
import { vbFirst, vbFirstAsync } from './first';

describe('vbFirst', () => {
	it('works out its values before the rest of the statement', () => {
		const ran: string[] = [];
		const next = (name: string): string => (ran.push(name), name);
		const all = vbFirst(next('b'), next('c'), (b, c) => [next('a'), b, c]);
		expect(all).toEqual(['a', 'b', 'c']);
		expect(ran).toEqual(['b', 'c', 'a']);
	});

	it('takes any number of values', () => {
		expect(vbFirst(1, 2, 3, 4, 5, (a, b, c, d, e) => a + b + c + d + e)).toBe(15);
	});

	it('waits for the rest', async () => {
		expect(await vbFirstAsync(1, 'x', async (n, s) => `${s}${n}`)).toBe('x1');
	});
});
