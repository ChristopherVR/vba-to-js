import { expect, it } from 'vitest';
import { checkBasic } from './test-support/check-basic';

it.each([false, true])(
	'keeps text defaults, explicit flags and named arguments local (VBA only: %s)',
	async (vbaOnly) => {
		const code = await checkBasic(
			`Option VBASupport 0
Option Explicit
Sub Main()
    Debug.Print InStr("AB", "a") & Replace("aB", "b", "X") & StrComp("A", "a", 0) & "|" & Office.TextProbe()
    Debug.Print TypeName(InStr("Book", "B")) & ":" & TypeName(InStr(Space(32767) & "X", "x"))
    Debug.Print CStr(InStr(String2:="a", Start:=2, String1:="aAa", Compare:=1))
    Debug.Print Replace("aBbC", "b", "X", Compare:=True) & ":" & Replace("aBbC", "b", "X", Compare:=False)
    Debug.Print StrComp("West", "west", 0) & ":" & StrComp("West", "west", 1)
    Debug.Print VBA.InStr("Abc", "a") & ":" & VBA.Strings.Replace("aBbC", "b", "X") & ":" & VBA.StrComp("West", "west", 0)
End Sub`,
			['1aX0|0aB-1', 'Integer:Long', '2', 'aXXC:aBXC', '0:-1', '0:aBXC:-1'],
			vbaOnly,
		);
		expect(code).toContain('VBA.Strings.Replace(');
		expect(code).toContain('String2:="a"');
	},
);

it.each([false, true])(
	'uses Option Compare Text only where the library calls for it (VBA only: %s)',
	async (vbaOnly) => {
		await checkBasic(
			`Option VBASupport 0
Option Compare Text
Sub Main()
    Debug.Print StrComp("West", "west") & ":" & StrComp("West", "west", 1)
    Debug.Print VBA.StrComp("West", "west") & ":" & VBA.StrComp("West", "west", 1)
    Debug.Print VBA.InStr("Abc", "a") & ":" & VBA.Strings.Replace("aBbC", "b", "X")
End Sub`,
			['0:-1', '0:0', '1:aXXC'],
			vbaOnly,
		);
	},
);

it.each([false, true])(
	'preserves ISO dates and two-digit years in mixed projects (VBA only: %s)',
	async (vbaOnly) => {
		const code = await checkBasic(
			`Option VBASupport 0
Option Explicit
Sub Main()
    Debug.Print CDateToIso(DateSerial(24, 2, 29)) & ":" & CDateToIso(Office.DateProbe())
    Debug.Print CDateToIso(VBA.DateSerial(24, 2, 29))
    Debug.Print CDateToIso(DateSerial(Day:=31, Month:=12, Year:=99))
    Debug.Print CDateToIso(CDateFromIso(String:="0100-01-01"))
    Debug.Print CDateToIso(Number:=-1)
    Debug.Print CDateToIso(CDateFromIso("20000229"))
    Debug.Print CDateToIso(DateSerial(2023, 2, 29))
End Sub`,
			['19240229:20240229', '20240229', '19991231', '01000101', '18991229', '20000229', '20230301'],
			vbaOnly,
		);
		expect(code).toContain('VBA.DateSerial(24, 2, 29)');
	},
);

it.each([false, true])(
	'reports invalid dates and unsupported comparison flags (VBA only: %s)',
	async (vbaOnly) => {
		await checkBasic(
			`Option VBASupport 0
Sub Main()
    Dim v As Variant
    On Error Resume Next
    v = CDateFromIso("1900-02-29")
    Debug.Print CStr(Err.Number)
    Err.Clear
    v = CDateFromIso("2023/08/02")
    Debug.Print CStr(Err.Number)
    Err.Clear
    v = DateSerial(2024, 13, 1)
    Debug.Print CStr(Err.Number)
    Err.Clear
    v = StrComp("a", "b", 2)
    Debug.Print CStr(Err.Number)
    Err.Clear
    v = InStr("AA", "a", Compare:=1)
    Debug.Print CStr(Err.Number)
    Err.Clear
    v = CDateToIso(2958466)
    Debug.Print Err.Number & ":" & TypeName(v)
End Sub`,
			['5', '5', '5', '5', '5', '5:Empty'],
			vbaOnly,
		);
	},
);
