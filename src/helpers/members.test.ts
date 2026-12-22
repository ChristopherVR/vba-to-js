import { describe, expect, it } from 'vitest';
import { vbCall, vbIndex, vbMember } from './statements';
import { vbSetMember } from './stores';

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

	it('reports an unset object on late-bound reads and calls', () => {
		expect(() => vbMember(null, 'Name')).toThrow(expect.objectContaining({ number: 91 }));
		expect(() => vbCall(null, 'Cells', 3)).toThrow(expect.objectContaining({ number: 91 }));
	});

	it('reports an unset object on a late-bound write', () => {
		expect(() => vbSetMember(null, 'Name', 'New name')).toThrow(
			expect.objectContaining({ number: 91 }),
		);
		expect(() => vbSetMember(3, 'Name', 'New name')).toThrow(
			expect.objectContaining({ number: 424 }),
		);
	});

	it('raises VBA error 451 when a visible property has no setter', () => {
		const record = {
			get Total() {
				return 7;
			},
		};
		expect(() => vbSetMember(record, 'total', 8)).toThrow(expect.objectContaining({ number: 451 }));
		expect(vbMember(record, 'Total')).toBe(7);
	});

	it('answer for members a class defines under those names, never the class link', () => {
		class Shape {
			prototype = 1;
			['constructor']() {
				return 'made';
			}
			toString(): string {
				return 'shape';
			}
			get valueOf(): number {
				return 7;
			}
		}
		class Plain {
			Name = 'p';
		}
		const s = new Shape();
		expect(vbCall(s, 'toString')).toBe('shape');
		expect(vbMember(s, 'valueOf')).toBe(7);
		expect(vbMember(s, 'Prototype')).toBe(1);
		expect(vbCall(s, 'constructor')).toBe('made');
		// A plain class's prototype links back to the class: that is JavaScript's, not the class's.
		expect(() => vbMember(new Plain(), 'constructor')).toThrow(
			expect.objectContaining({ number: 438 }),
		);
		// `__proto__` is read only as a field of the object itself, never the prototype link.
		const record = Object.defineProperty({}, '__proto__', { value: 3, writable: true });
		expect(vbMember(record, '__proto__')).toBe(3);
		vbSetMember(record, '__proto__', 4);
		expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
		expect(vbMember(record, '__proto__')).toBe(4);
	});

	it('never return a function that compiles code or redefines an object', () => {
		const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
		const GeneratorFunction = Object.getPrototypeOf(function* () {}).constructor;
		const host = {
			ctor: Function,
			asyncCtor: AsyncFunction,
			generator: GeneratorFunction,
			define: Object.getOwnPropertyDescriptor(Object.prototype, '__defineGetter__')
				?.value as unknown,
			call: Function.prototype.call,
			async Wait() {
				return true;
			},
		};
		for (const name of ['ctor', 'asyncCtor', 'generator', 'define', 'call']) {
			expect(() => vbMember(host, name)).toThrow(expect.objectContaining({ number: 438 }));
			expect(() => vbCall(host, name, 'return 1')).toThrow(
				expect.objectContaining({ number: 438 }),
			);
		}
		for (const name of ['__defineGetter__', '__defineSetter__', '__lookupGetter__'])
			expect(() => vbCall(host, name, 'x', () => 1)).toThrow(
				expect.objectContaining({ number: 438 }),
			);
		// A host function is no object to look members up on: no `.constructor`, `.call`, `.bind`.
		for (const name of ['constructor', 'call', 'apply', 'bind'])
			expect(() => vbMember(host.Wait, name)).toThrow(expect.objectContaining({ number: 438 }));
		expect(Object.getOwnPropertyDescriptor(host, 'x')).toBeUndefined();
	});
});
