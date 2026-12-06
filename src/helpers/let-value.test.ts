import { describe, expect, it } from 'vitest';
import { asVariant } from './implicit';
import { newArray } from './arrays';
import { Collection } from './objects';
import { Null, toValue, VbDate } from './values';

class Cell {
	Value = 7;
}

class Counter {
	get Total(): number {
		return 42;
	}
	Value(): number {
		return -1;
	}
}

const refused = (n: number) => expect.objectContaining({ number: n });

describe('asVariant: the value a Let of an object stores', () => {
	it('stores anything that is not an object as it is', () => {
		const date = new VbDate(1);
		const array = newArray('Long', [0, 2]);
		for (const v of [1, 'a', true, undefined, Null, date, array]) expect(asVariant(v)).toBe(v);
	});

	it('raises 91 for Nothing and 438 for an object without a default member', () => {
		expect(() => asVariant(null)).toThrow(refused(91));
		expect(() => asVariant({ Name: 'x' })).toThrow(refused(438));
		expect(() => asVariant(Object.create(null))).toThrow(refused(438));
		expect(() => asVariant(new Cell(), '')).toThrow(refused(438));
	});

	it('raises 450 for a default member that needs arguments, as a Collection has', () => {
		expect(() => asVariant(new Collection())).toThrow(refused(450));
		expect(() => asVariant({ Item: (i: number) => i })).toThrow(refused(450));
	});

	it('reads the default member the translator names, else _Default, Value or Item', () => {
		expect(asVariant(new Counter(), 'Total')).toBe(42);
		expect(asVariant(new Cell())).toBe(7);
		expect(asVariant({ _Default: 1, Value: 2 })).toBe(1);
		expect(asVariant({ Item: () => 3 })).toBe(3);
	});

	it('never reads JavaScript machinery as a default member', () => {
		for (const name of ['constructor', 'toString', 'valueOf', '__proto__'])
			expect(() => asVariant(new Cell(), name)).toThrow(refused(438));
		expect(() => asVariant({ Value: Function })).toThrow(refused(438));
		const adapter = toValue(new Cell());
		if (adapter.vt !== 9 || adapter.v === null) throw new Error('not an object');
		for (const name of ['constructor', 'toString', '__proto__'])
			expect(() => adapter.v?.get(name, [])).toThrow(refused(438));
	});
});
