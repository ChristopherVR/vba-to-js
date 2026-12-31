// Statements that start with a name Excel reads as a statement of its own.
import { expect, it } from 'vitest';
import { vbaIdentifier } from './own-names';
import { legalStart } from './statement-starts';

it.each([
	['go 1', 'Call go(1)'],
	['go (x), -1', 'Call go((x), -1)'],
	['line', 'Call line'],
	['name "q (", (x)', 'Call name("q (", (x))'],
	['name "x As y"', 'Call name("x As y")'],
	['width(1) = 5', 'Let width(1) = 5'],
	['width(1).x = 3', 'Let width(1).x = 3'],
	['name("a ) b") = ")"', 'Let name("a ) b") = ")"'],
	['name(0).Add 1, "a b"', 'Call name(0).Add(1, "a b")'],
	['name(f(1)).Clear', 'Call name(f(1)).Clear'],
	[`${vbaIdentifier('mid')} 1, 2`, `Call ${vbaIdentifier('mid')}(1, 2)`],
	[`${vbaIdentifier('error')} "x"`, `Call ${vbaIdentifier('error')}("x")`],
])('%s', (line, legal) => {
	expect(legalStart(line)).toBe(legal);
});

it.each([
	'name = 1',
	'name.Add 1',
	'Set name(0) = x',
	'Name As String * 5',
	'Name(3) As Long',
	'Name "a.txt" As "b.txt"',
	'Name a & "x" As b',
	'Line Input #1, s',
	'Width #1, 80',
	'Mid(s, 1, 1) = "x"',
	'Error 5',
	'goods 1',
	'lines(1) = 2',
])('leaves %s', (line) => {
	expect(legalStart(line)).toBe(line);
});
