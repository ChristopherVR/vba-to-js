import { tempRef, vArr, VbaArray, vLng, vObj, vStr } from 'vba-interpreter/runtime';
import { describe, expect, it } from 'vitest';
import { ConvertedRef, HeldCell, writeBack } from './held-cell';
import { Pins } from './pins';

/** An object that counts its references, as a class instance does. */
function counted() {
	const object = {
		count: 0,
		retain: () => ++object.count,
		release: () => --object.count,
		escape: () => {},
		// How the runtime knows an object that counts.
		[Symbol.for('vba.counted')]: true,
	};
	return { object, value: vObj(object as never) };
}
const array = (n: number) => new VbaArray(12, [{ lo: 0, hi: n }], {});

describe('what a statement borrows', () => {
	it('locks the array of a ByRef element until the statement ends', () => {
		const pins = new Pins();
		const a = array(1);
		const mark = pins.size;
		pins.elem(a, [1]).set(vLng(5));
		expect(a.locked).toBe(1);
		pins.unpin(mark);
		expect([a.locked, a.get([1])]).toEqual([0, vLng(5)]);
		expect(() => pins.elem(a, [2])).toThrow();
		expect([a.locked, pins.size]).toEqual([0, mark]);
	});

	it('unlocks the array of a ByRef element while a later argument runs, and after the call', () => {
		const pins = new Pins();
		const outer = array(0);
		const a = array(0);
		pins.elem(outer, [0]);
		const mark = pins.size;
		pins.elem(a, [0]);
		const loose = pins.loosen(mark);
		expect([outer.locked, a.locked]).toEqual([1, 0]);
		// The argument passed an element of the same array itself.
		pins.elem(a, [0]);
		expect(pins.relock(loose, 'value')).toBe('value');
		expect([outer.locked, a.locked]).toEqual([1, 2]);
		expect(pins.called(mark, 'result')).toBe('result');
		expect([outer.locked, a.locked, pins.size]).toEqual([1, 0, 3]);
		pins.unpin(0);
		expect([outer.locked, a.locked, pins.size]).toEqual([0, 0, 0]);
	});

	it('gives the arguments back after the list, and the object of the call at the end', () => {
		const pins = new Pins();
		const receiver = counted();
		const argument = counted();
		pins.lend(receiver.value);
		pins.argument(argument.value);
		pins.argument(vLng(1));
		expect([receiver.object.count, argument.object.count]).toEqual([1, 1]);
		expect(pins.taken('last', 2)).toBe('last');
		expect([receiver.object.count, argument.object.count]).toEqual([1, 0]);
		pins.unpin(0);
		expect([receiver.object.count, pins.size]).toEqual([0, 0]);
	});

	it('holds what an array holds with the array', () => {
		const pins = new Pins();
		const { object, value } = counted();
		const a = array(0);
		a.set([0], value);
		expect(object.count).toBe(0);
		pins.lend(vArr(a));
		expect(object.count).toBe(1);
		pins.unpin(0);
		expect(object.count).toBe(0);
	});
});

describe('cells of ByRef arguments', () => {
	it('count from their first activation on', () => {
		const { object, value } = counted();
		const next = counted();
		const cell = new HeldCell(value);
		expect(object.count).toBe(0);
		expect([cell.adopt(), cell.adopt()]).toEqual([true, false]);
		cell.set(next.value);
		expect([object.count, next.object.count]).toEqual([0, 1]);
	});

	it('write back every converted argument before the first error is raised', () => {
		const failing = {
			get: () => vLng(0),
			set: () => {
				throw new Error('first');
			},
		};
		const place = tempRef(vStr('3'));
		const refs = [new ConvertedRef(failing, 3, vLng(1)), new ConvertedRef(place, 3, vLng(3))];
		expect(() => writeBack('result', refs)).toThrow('first');
		expect(place.get()).toEqual(vLng(3));
		expect(writeBack('result', [vLng(1), tempRef(vLng(2))])).toBe('result');
	});
});
