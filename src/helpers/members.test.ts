import { describe, expect, it } from 'vitest';
import { vbCall, vbIndex, vbMember, vbSetMember } from './statements';

class Sheet {
	Name = 'Data';
	Cells(i: number): number {
		return i * 2;
	}
}

describe('late-bound members', () => {
	it('never reach JavaScript machinery through a VBA member name', () => {
		const sheet = new Sheet();
		for (const name of [
			'constructor',
			'Constructor',
			'__proto__',
			'prototype',
			'toString',
			'valueOf',
		]) {
			expect(() => vbCall(sheet, name)).toThrow(expect.objectContaining({ number: 438 }));
			expect(() => vbMember(sheet, name)).toThrow(expect.objectContaining({ number: 438 }));
			expect(() => vbSetMember(sheet, name, 1)).toThrow(expect.objectContaining({ number: 438 }));
		}
		expect(() => vbCall(() => 1, 'call')).toThrow(expect.objectContaining({ number: 438 }));
		expect(() => vbCall(Object, 'constructor', 'return 1')).toThrow(
			expect.objectContaining({ number: 438 }),
		);
		expect(Object.prototype).not.toHaveProperty('x');
	});

	it('still reach the members an object has', () => {
		const sheet = new Sheet();
		expect(vbCall(sheet, 'name')).toBe('Data');
		expect(vbCall(sheet, 'Cells', 3)).toBe(6);
		expect(vbIndex({ Item: (k: string) => k.toUpperCase() }, 'a')).toBe('A');
		const bag: Record<string, unknown> = { constructor: 5 };
		expect(vbMember(bag, 'constructor')).toBe(5);
		vbSetMember(bag, 'constructor', 6);
		expect(bag.constructor).toBe(6);
	});
});
