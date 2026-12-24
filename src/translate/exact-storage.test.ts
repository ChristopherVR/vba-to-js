import { expect, it } from 'vitest';
import { check } from './test-support/check-dispatch';
import { translateAndRun } from './test-support/run';

it('keeps exact values through Abs and decimal conversions while returning plain typed Doubles', async () => {
	await check(
		`Option Explicit
Sub Main()
    Dim a As Currency, price As Currency, large As LongLong, half As Double
    a = "900000000000000.0001"
    price = Abs(-a)
    large = "9007199254740993"
    Debug.Print CStr(price)
    Debug.Print CStr(Abs(-large))
    Debug.Print CStr(CCur(CDec("900000000000000.0001")))
    a = 2
    half = a / 2
    Debug.Print CStr(half = 1#)
    On Error Resume Next
    large = CLngLng("9223372036854775807")
    large = large + 1
    Debug.Print CStr(Err.Number) & ":" & CStr(large)
End Sub`,
		{},
		[
			'900000000000000.0001',
			'9007199254740993',
			'900000000000000.0001',
			'True',
			'6:9223372036854775807',
		],
	);
});

// Output of a desktop Excel 16.0.20625 x64 Function returning these fields concatenated.
it('keeps values on both sides of a JavaScript rounding boundary distinct', async () => {
	const code = await check(
		`Option Explicit
Public Sub Main()
    Dim amount As Currency, price As Currency, prices(1 To 2) As Currency
    Dim n As LongLong, m As LongLong, nums(1 To 2) As LongLong
    Dim d As Variant, e As Variant
    amount = CCur("900000000000000.0001")
    price = amount + CCur("0.0001")
    prices(1) = price
    n = CLngLng("9007199254740993")
    m = n + 1
    nums(1) = m
    d = CDec("12345678901234567890.0001")
    e = d + CDec("0.0001")
    Debug.Print CStr(amount) & "|" & CStr(price) & "|" & CStr(price - amount) & "|" & CStr(price > amount) & "|" & CStr(prices(1))
    Debug.Print CStr(n) & "|" & CStr(m) & "|" & CStr(m - n) & "|" & CStr(n > CLngLng("9007199254740992")) & "|" & CStr(nums(1))
    Debug.Print CStr(d) & "|" & CStr(e) & "|" & CStr(e - d) & "|" & CStr(d < e)
End Sub`,
		{},
		[
			'900000000000000.0001|900000000000000.0002|0.0001|True|900000000000000.0002',
			'9007199254740993|9007199254740994|1|True|9007199254740994',
			'12345678901234567890.0001|12345678901234567890.0002|0.0001|True',
		],
	);
	expect(code).toContain('Dim amount As Currency');
	expect(code).toContain('Dim n As LongLong');
});

it('carries exact Currency and LongLong literal digits through comparisons and ByRef', async () => {
	const code = await check(
		`Option Explicit
Private Sub Increase(ByRef cost As Currency, ByRef total As LongLong)
    cost = cost + 0.0001@
    total = total + 1
End Sub
Sub Main()
    Dim a As Currency, b As LongLong
    a = 900000000000000.0001@
    b = 9007199254740993^
    Debug.Print CStr(a) & ":" & CStr(b)
    Increase a, b
    Debug.Print CStr(a) & ":" & CStr(b)
    Select Case b
        Case 9007199254740993^
            Debug.Print "bad"
        Case 9007199254740994^
            Debug.Print "ok"
    End Select
End Sub`,
		{},
		['900000000000000.0001:9007199254740993', '900000000000000.0002:9007199254740994', 'ok'],
	);
	expect(code).toContain('900000000000000.0001@');
	expect(code).toContain('9007199254740993^');
});

it('increments and stops exact counters even where JavaScript ++ would stall', async () => {
	const code = await check(
		`Sub Main()
    Dim i As LongLong, n As Integer
    For i = 9007199254740992^ To 9007199254740993^
        n = n + 1
        If n > 5 Then Exit For
        Debug.Print CStr(i)
    Next
    Debug.Print CStr(i)
End Sub`,
		{},
		['9007199254740992', '9007199254740993', '9007199254740994'],
	);
	expect(code).toContain('For i = 9007199254740992^ To 9007199254740993^');
});

it('keeps precise internal function results and rounds at JS boundaries when asked to', async () => {
	const received: unknown[] = [];
	const activeCell = { Value: undefined };
	const source = `Public Function Price() As Currency
    Price = "900000000000000.0001"
End Function
Public Function Main() As LongLong
    Dim v As Currency
    v = Price()
    Debug.Print CStr(v)
    ActiveCell.Value = v
    Application.Record v
    Main = "9007199254740993"
End Function`;
	const run = await translateAndRun(
		[{ name: 'M', source, kind: 'standard' }],
		'M',
		'Main',
		{
			ActiveCell: activeCell,
			Application: { Record: (value: unknown) => received.push(value) },
		},
		{ roundNumbers: true },
	);
	expect(run.result.diagnostics).toEqual([]);
	expect(run.error).toBeNull();
	expect(run.printed).toEqual(['900000000000000.0001']);
	expect(activeCell.Value).toBe(900000000000000);
	expect(received).toEqual([900000000000000]);
	expect(run.value).toBe(9007199254740992);
});

it('keeps objects alive in the arrays a host receives', async () => {
	const given: unknown[] = [];
	const { printed, error } = await translateAndRun(
		[
			{
				name: 'Main',
				kind: 'standard',
				source: `Sub Main()
Dim v, c(1) As Variant
v = Array(1, New Item)
Host.Keep v
Host.Keep Array(New Item)
Set c(0) = New Item
Debug.Print "end"
End Sub`,
			},
			{
				name: 'Item',
				kind: 'class',
				source: 'Private Sub Class_Terminate()\nDebug.Print "bye"\nEnd Sub',
			},
		],
		'Main',
		'Main',
		{ Host: { Keep: (v: unknown) => void given.push(v) } },
		undefined,
		{ exactNumbers: 'bigint', hostGlobals: ['Host'] },
	);
	expect(error).toBeNull();
	expect(given).toHaveLength(2);
	expect(printed).toEqual(['end', 'bye']);
});
