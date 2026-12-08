import { expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

const source = (keyword: 'GoTo' | 'GoSub', selector: number): string => `Option Explicit
Function Pick() As Double
    Debug.Print "evaluated"
    Pick = ${selector}
End Function
Sub Main()
    On Pick() ${keyword} Branch
    Debug.Print "continued"
    Exit Sub
Branch:
    Debug.Print "branched"
${keyword === 'GoSub' ? '    Return' : ''}
End Sub
`;

it.each([
	['GoTo', 0.6, ['evaluated', 'branched'], false],
	['GoTo', 255, ['evaluated', 'continued'], false],
	['GoTo', -1, ['evaluated'], true],
	['GoSub', 1, ['evaluated', 'branched', 'continued'], false],
	['GoSub', 0, ['evaluated', 'continued'], false],
	['GoSub', 256, ['evaluated'], true],
] as const)('runs On ... %s with selector %s', async (keyword, selector, expected, invalid) => {
	const { result, error, printed } = await translateAndRun(
		[{ name: 'Branches', kind: 'standard', source: source(keyword, selector) }],
		'Branches',
		'Main',
	);
	expect(result.diagnostics).toEqual([]);
	expect(printed).toEqual(expected);
	if (invalid) expect(error).toMatchObject({ number: 5 });
	else expect(error).toBeNull();
});
