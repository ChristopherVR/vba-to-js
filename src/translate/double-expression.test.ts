// Desktop Excel 16.0.20625 on Windows. A store to Double before CStr keeps
// the result formatting independent of how automation marshals a number.
import { expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { check } from './test-support/check-dispatch';

it('keeps typed Double intermediates through arithmetic, with rounding at storage and call boundaries', async () => {
	const back = await check(
		`Option Explicit
Private Const Big As Double = 9007199254740992#
Private Const Diff As Double = (Big + 1#) - Big
Private Function EchoValue(ByVal number As Double) As Double
    EchoValue = number
End Function
Sub Main()
    Dim a As Double, b As Double, c As Double, x As Variant
    a = Big
    b = 1#
    c = a + b
    x = a
    Debug.Print CStr(Diff)
    Debug.Print CStr(a + b - a)
    Debug.Print CStr(c - a)
    Debug.Print CStr(EchoValue(a + b) - a)
    Debug.Print CStr((a + b) - EchoValue(a))
    Debug.Print CStr((x + b) - x)
    Debug.Print CStr((a + b) - CDbl(x))
    Debug.Print CStr(-(-a - b) - a)
    Debug.Print CStr((a + b) - (a - b))
    x = (a + b) - a
    Debug.Print TypeName(x) & ":" & CStr(x)
    a = 18446744073709551616#
    Debug.Print CStr((a + 1#) - a)
    Debug.Print CStr((a + 3#) - a)
    Debug.Print CStr(a - (a - 1#))
    a = 0.5
    Debug.Print CStr(Second(CDate(a / 86400 + 10 / 86400)))
    Debug.Print CStr(Second(CDate(EchoValue(a / 86400) + EchoValue(10 / 86400))))
End Sub`,
		{},
		['1', '1', '0', '0', '1', '0', '1', '1', '2', 'Double:1', '0', '4', '1', '10', '11'],
	);
	expect(back).toContain('Const Diff As Double = Big + 1# - Big');
	expect(back).toContain('a - (a - 1#)');
});

it('distinguishes unqualified numeric intrinsics and qualified VBA library calls', async () => {
	const back = await check(
		`Sub Main()
    Dim a As Double, b As Double
    a = 9007199254740992#
    b = 1#
    Debug.Print CStr(Abs(-a - b) - a)
    Debug.Print CStr(Fix(a + 1.5) - a)
    Debug.Print CStr(Int(-a - 1.5) + a)
    Debug.Print CStr(VBA.Math.Abs(a + b) - a)
    a = 1#
    Debug.Print CStr(Int(a - 1E-18))
    Debug.Print CStr(VBA.Int(a - 1E-18))
    Debug.Print CStr(VBA.Conversion.Int(a - 1E-18))
    Debug.Print CStr(Fix(-a + 1E-18))
    Debug.Print CStr(-(a - a) * a)
End Sub`,
		{},
		['1', '1', '-2', '0', '0', '1', '1', '-0', '-0'],
	);
	expect(back).toContain('VBA.Math.Abs(');
	expect(back).toContain('VBA.Int(');
	expect(back).toContain('VBA.Conversion.Int(');
});

it('allows large intermediate products and traps errors at the correct operation', async () => {
	await check(
		`Sub Main()
    Dim a As Double, d As Double
    On Error Resume Next
    a = 1E+308
    d = (a * 10#) / a
    Debug.Print CStr(d)
    d = a * 10#
    Debug.Print CStr(Err.Number)
    Err.Clear
    d = (a * 10#) / 0#
    Debug.Print CStr(Err.Number)
    Err.Clear
    d = (a - a) / (a - a)
    Debug.Print CStr(Err.Number)
    a = 1E-300
    d = (a * 1E-30) / a * 1E30
    Debug.Print CStr(d)
End Sub`,
		{},
		['10', '6', '11', '6', '1'],
	);
});

it('reverses edits to the expression itself and rejects unsupported operator names', () => {
	const reverse = (op: string) =>
		reverseModules([
			{
				fileName: 'Math.ts',
				source: `import { finishDouble, extendedDouble } from 'vba-to-js/helpers';
export function Main(a: number, b: number): number {
    return finishDouble(extendedDouble(a, '${op}', extendedDouble(a, '-', b)));
}`,
			},
		]);
	expect(reverse('/').modules[0]?.code).toContain('Main = a / (a - b)');
	expect(reverse('unknown').diagnostics.length).toBeGreaterThan(0);
});
