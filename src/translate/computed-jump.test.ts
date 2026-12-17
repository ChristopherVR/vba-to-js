import { describe, expect, it } from 'vitest';
import { runVba } from '../compile/test-support/run-vba';
import { translateAndRun } from './test-support/run';

const source = (
	keyword: 'GoTo' | 'GoSub',
	selector: string,
	type: 'Double' | 'Long' | 'Variant',
): string => `Option Explicit
Function Pick() As ${type}
    Debug.Print "evaluated"
    Pick = ${selector}
End Function
Sub Main()
    On Pick() ${keyword} First, Second
    Debug.Print "continued"
    Exit Sub
First:
    Debug.Print "first"
${keyword === 'GoSub' ? '    Return' : '    Exit Sub'}
Second:
    Debug.Print "second"
${keyword === 'GoSub' ? '    Return' : '    Exit Sub'}
End Sub
`;

describe.each(['GoTo', 'GoSub'] as const)('computed %s', (keyword) => {
	it.each([
		['0.5', 'Double', [], 0],
		['1.49', 'Double', ['first'], 0],
		['1.5', 'Double', ['second'], 0],
		['2.5', 'Double', ['second'], 0],
		['255', 'Double', [], 0],
		['256', 'Double', [], 5],
		['32767.5', 'Double', [], 6],
		['32768', 'Long', [], 6],
		['-32769', 'Long', [], 6],
		['-1', 'Double', [], 5],
		['Empty', 'Variant', [], 0],
		['CVErr(1)', 'Variant', [], 13],
		['CVErr(2042)', 'Variant', [], 13],
		['Null', 'Variant', [], 94],
	] as const)(
		'coerces %s (%s) once to Integer before checking the range',
		async (selector, type, branch, number) => {
			const input = source(keyword, selector, type);
			const expected = [
				'evaluated',
				...branch,
				...(number === 0 && (!branch.length || keyword === 'GoSub') ? ['continued'] : []),
			];
			const compiled = await runVba(input);
			const translated = await translateAndRun(
				[{ name: 'Branches', kind: 'standard', source: input }],
				'Branches',
				'Main',
			);
			expect(compiled.diagnostics).toEqual([]);
			expect(translated.result.diagnostics).toEqual([]);
			expect.soft(compiled.output).toEqual(expected);
			expect.soft(translated.printed).toEqual(expected);
			if (number) {
				expect.soft(compiled.result).toMatchObject({ ok: false, error: { number } });
				expect.soft(translated.error).toMatchObject({ number });
			} else {
				expect.soft(compiled.result.ok).toBe(true);
				expect.soft(translated.error).toBeNull();
			}
		},
	);
});

it('records selector overflow at the failing instruction and resumes at the next one', async () => {
	const input = `Sub Main()
    On Error Resume Next
    On 32768& GoTo Unexpected
    Debug.Print CStr(Err.Number)
    Err.Clear
    On 1 GoSub Chosen
    Debug.Print CStr(Err.Number)
    Exit Sub
Unexpected:
    Debug.Print "wrong target"
    Exit Sub
Chosen:
    Debug.Print "right target"
    Return
End Sub`;
	const compiled = await runVba(input);
	const translated = await translateAndRun(
		[{ name: 'Branches', kind: 'standard', source: input }],
		'Branches',
		'Main',
	);
	expect(compiled.diagnostics).toEqual([]);
	expect(translated.result.diagnostics).toEqual([]);
	expect(compiled.result.ok).toBe(true);
	expect(translated.error).toBeNull();
	expect(compiled.output).toEqual(['6', 'right target', '0']);
	expect(translated.printed).toEqual(compiled.output);
});
