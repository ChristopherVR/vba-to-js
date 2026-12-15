// Arithmetic results from the interpreter's desktop Excel 16.0.20625 x64
// Currency probes. Also exercise named calls and reversal of implicit stores.
import { expect, it } from 'vitest';
import { check } from './test-support/check-dispatch';

it('widens the scaled integer and preserves the explicit CDbl boundary', async () => {
	const back = await check(
		`Option Explicit
Private Function PassDbl(ByVal x As Double) As Double
    PassDbl = x
End Function
Sub Main()
    Dim money As Currency, other As Currency, big As Double, saved As Double
    Dim vm As Variant, v As Variant
    money = CCur("0.1")
    Debug.Print CStr(money * 1! - CDbl(money))
    Debug.Print CStr((money / 3#) * 3# - CDbl(money))
    v = money * 1!
    Debug.Print TypeName(v)
    v = money + 0.00006#
    Debug.Print TypeName(v) & ":" & CStr(v)
    money = CCur("900719925474.0995")
    other = CCur("0.0001")
    big = 900719925474#
    vm = money
    saved = money
    Debug.Print CStr(saved - big)
    Debug.Print CStr(CDbl(vm) - big)
    Debug.Print CStr(VBA.CDbl(money) - big)
    Debug.Print CStr(PassDbl(x:=money) - big)
    Debug.Print CStr(PassDbl(vm) - big)
    Debug.Print CStr((money / other) - big * 10000#)
    Debug.Print CStr((vm / other) - big * 10000#)
End Sub`,
		{},
		[
			'-5.54975987041018E-18',
			'-5.54298360683214E-18',
			'Double',
			'Currency:0.1001',
			'0.0994873046875',
			'0.0994873046875',
			'0.099609375',
			'0.0994873046875',
			'0.0994873046875',
			'995',
			'996',
		],
	);
	expect(back).toContain('VBA.CDbl(money)');
	expect(back).toContain('CDbl(vm)');
	expect(back).toContain('PassDbl(x:=money)');
});

it('rounds to Currency once through assignments, parameters, and signed ties', async () => {
	const back = await check(
		`Option Explicit
Private Function PassCur(ByVal amount As Currency) As Currency
    PassCur = amount
End Function
Sub Main()
    Dim other As Currency, saved As Currency, stored(1) As Currency, vm As Variant
    other = CCur("0.0001")
    vm = other
    saved = other / 2#
    stored(1) = 3# / 20000#
    Debug.Print CStr(saved) & ":" & CStr(stored(1))
    Debug.Print CStr(PassCur(amount:=other / 2#))
    Debug.Print CStr(CCur(1# / 20000#))
    Debug.Print CStr(CCur(CDbl(1# / 20000#)))
    Debug.Print CStr(VBA.CCur(other / 2#))
    Debug.Print CStr(CCur(Abs(-other / 2#)))
    Debug.Print CStr(CCur(-5# / 20000#))
    Debug.Print CStr(CCur(-7# / 20000#))
    Debug.Print CStr((other / 2#) + other - other)
    Debug.Print CStr((other / 2#) + vm - vm)
End Sub`,
		{},
		['0:0.0002', '0', '0', '0.0001', '0.0001', '0', '-0.0002', '-0.0004', '0', '0.0001'],
	);
	expect(back).toContain('saved = other / 2#');
	expect(back).toContain('CCur(CDbl(1# / 20000#))');
	expect(back).toContain('VBA.CCur(other / 2#)');
});

it('keeps the last digits near the Currency limit and preserves conversion errors', async () => {
	await check(
		`Sub Main()
    Dim money As Currency, vm As Variant
    money = CCur("922337203685477.5806")
    Debug.Print CStr(CCur(money / 1#) - money)
    Debug.Print CStr(money * 1# - 922337203685477#)
    Debug.Print CStr(CDbl(CVErr(4711)))
    On Error Resume Next
    vm = CCur(CDbl(money))
    Debug.Print CStr(Err.Number)
    Err.Clear
    vm = CDbl(Null)
    Debug.Print CStr(Err.Number) & ":" & TypeName(vm)
End Sub`,
		{},
		['0', '0.58062744140625', '4711', '6', '94:Empty'],
	);
});
