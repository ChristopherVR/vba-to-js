import { describe, expect, it } from 'vitest';
import { heldMe } from './me-arguments';

const many = (name: string): number | null =>
	({ arraypush: 1, newobject: 0, gather: 0 })[name] ?? null;
const held = (line: string): string => heldMe(line, many, () => 'Held');

describe('Me in a ParamArray', () => {
	it.each([
		['x = Array(Me)', 'x = Array(Held(Me))'],
		['x = Array(1, Me, "Me")', 'x = Array(1, Held(Me), "Me")'],
		['x = Array(Array(Me, 1), f(Me))', 'x = Array(Array(Held(Me), 1), f(Me))'],
		['S.ArrayPush all, Me, Me', 'S.ArrayPush all, Held(Me), Held(Me)'],
		[
			'If a Then S.ArrayPush all, Me Else gather Me',
			'If a Then S.ArrayPush all, Held(Me) Else gather Held(Me)',
		],
		['a = 1: gather 2, Me: b = 2', 'a = 1: gather 2, Held(Me): b = 2'],
		[
			'Set o = S.NewObject("k", Me) \' Array(Me)',
			'Set o = S.NewObject("k", Held(Me)) \' Array(Me)',
		],
		['CallByName o, "M", VbMethod, Me', 'CallByName o, "M", VbMethod, Held(Me)'],
	])('%s', (line, expected) => {
		expect(held(line)).toBe(expected);
		expect(held(expected)).toBe(expected);
	});

	it.each([
		'Set x = Me',
		'S.ArrayPush Me, 1',
		'x = Array(Me.Name, Me Is Nothing)',
		'CallByName Me, "M", VbMethod',
		'c.Add Me',
		'x = "Array(Me)"',
		'x = f(Me)',
	])('%s stays', (line) => expect(held(line)).toBe(line));
});
