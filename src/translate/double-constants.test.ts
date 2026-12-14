import { expect, it } from 'vitest';
import { foldedDouble } from '../helpers/index';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';

it('rounds a constant once, retains its source, and rounds runtime terms separately', async () => {
	const source = `Public Const Halfway As Double = 0.5 / 86400 + 10 / 86400
Sub Main()
    Dim a As Double, b As Double, n As Variant
    a = 0.5 / 86400
    b = 10 / 86400
    Debug.Print CStr(Second(CDate(0.5 / 86400 + 10 / 86400)))
    Debug.Print CStr(Second(CDate(Halfway)))
    Debug.Print CStr(Second(CDate(a + b)))
    n = (9223372036854775808# + 1#) - 9223372036854775808#
    Debug.Print TypeName(n) & ":" & CStr(n)
    On Error Resume Next
    n = 1# / 0#
    Debug.Print CStr(Err.Number)
End Sub`;
	const run = await translateAndRun([{ name: 'M', kind: 'standard', source }], 'M', 'Main');
	const lines = ['10', '10', '11', 'Double:1', '11'];
	expect(run.result.diagnostics).toEqual([]);
	expect(run.error).toBeNull();
	expect(run.printed).toEqual(lines);
	const file = run.result.modules[0]!;
	expect(file.code).toContain('foldedDouble(0.5 / 86400 + 10 / 86400,');
	expect(file.code).toContain('a + b');
	const back = reverseModules([{ fileName: file.fileName, source: file.code }]);
	expect(back.diagnostics).toEqual([]);
	expect(back.modules[0]?.code).toContain(
		'Public Const Halfway As Double = 0.5 / 86400 + 10 / 86400',
	);
	expect(back.modules[0]?.code).toContain('9223372036854775808# + 1#');
	expect(await runVba(back.modules, 'Main')).toEqual({ lines, error: null });
});

it('keeps a changed numeric expression in edited TypeScript', () => {
	expect(foldedDouble(7, 0, 1)).toBe(7);
	const back = reverseModules([
		{
			fileName: 'M.ts',
			source: `import { foldedDouble } from 'vba-to-js/helpers';
export function Edited(): number { return foldedDouble(3 + 4, 0, 1); }`,
		},
	]);
	expect(back.diagnostics).toEqual([]);
	expect(back.modules[0]?.code).toContain('Edited = 3 + 4');
});
