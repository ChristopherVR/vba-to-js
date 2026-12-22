import { expect, it } from 'vitest';
import { configureHelpers, Err, Erl, session } from './index';
import { VbaAbort, VbaRuntimeError } from 'vba-interpreter/runtime';
import { trappedError } from './errors';

it('bounds repeated retries and never swallows a host abort', () => {
	const frame = Err.frame();
	try {
		configureHelpers({ limits: { ...session().limits, maxIterations: 1 } });
		frame.onError('goto', 'repair');
		frame.at('divide', 'done');
		frame.line(10);
		const cancelled = new VbaAbort('cancel');
		expect(() => frame.trap(cancelled)).toThrow(cancelled);
		expect(frame.trap(new VbaRuntimeError(11))).toBe('repair');
		expect(Erl(frame)).toBe(10);
		expect(frame.resume('retry')).toBe('divide');
		expect(Erl(frame)).toBe(0);
		expect(() => frame.trap(new VbaRuntimeError(11))).toThrow(VbaAbort);
	} finally {
		configureHelpers();
	}
});

it('limits the pending GoSub addresses in each procedure independently', () => {
	try {
		configureHelpers({ limits: { ...session().limits, maxCallDepth: 2 } });
		const frame = Err.frame();
		const stack = frame.returnStack();
		frame.onError('goto', 'localHandler');
		stack.push('one');
		stack.push('two');
		expect(stack.pop()).toBe('two');
		stack.push('three');
		expect(() => stack.push('four')).toThrow(new VbaRuntimeError(28));
		expect(stack.pop()).toBe('three');
		expect(stack.pop()).toBe('one');
	} finally {
		configureHelpers();
	}
});

it.each([
	["Cannot read properties of null (reading 'Tag')", 91],
	["Cannot set properties of null (setting 'Tag')", 91],
	["Cannot read properties of undefined (reading 'Tag')", 424],
	["null is not an object (evaluating 'a.Tag')", 91],
	["undefined is not an object (evaluating 'a.Tag')", 424],
	['can\'t access property "Tag", a is null', 91],
	['a is null', 91],
	['a.b is undefined', 424],
])('gives a member of no object its VBA error: %s', (message, number) => {
	expect(trappedError(new TypeError(message))).toMatchObject({ number });
});

it('leaves every other error as it is', () => {
	const other = [new TypeError('a.Go is not a function'), new Error('a is null'), 'a is null'];
	for (const e of other) expect(trappedError(e)).toBe(e);
});
