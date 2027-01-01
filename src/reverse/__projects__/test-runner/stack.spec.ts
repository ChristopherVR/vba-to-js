import { describe, expect, it } from './framework';
import { EmptyError, Stack } from './stack';
describe('Stack', () => {
	it('pushes', () => {
		expect(new Stack<number>().push(1, 2).toArray()).toEqual([1, 2]);
	});
	describe('pop', () => {
		it('gives the last', () => {
			const s = new Stack<string>().push('a', 'b');
			expect(s.pop()).toBe('b');
			expect(s.size).toBe(1);
		});
		it('fails when empty', () => {
			expect(() => new Stack().pop()).toThrow(EmptyError);
		});
		it('is wrong', () => {
			expect(() => new Stack().pop()).toThrow(TypeError);
		});
	});
	it('waits', async () => {
		const v = await Promise.resolve(3);
		expect(v).toBe(4);
	});
});
