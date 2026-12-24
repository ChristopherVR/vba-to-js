// VarPtr, StrPtr and AddressOf: what the translator writes for them and what it reports. The
// programs in `__parity__` compare their results with the compiled program and the round trip.
import { describe, expect, it } from 'vitest';
import { runVba } from '../compile/test-support/run-vba';
import { reverseModules } from '../reverse/index';
import { translateModules } from './index';
import { translateAndRun } from './test-support/run';

const CANCEL = `Private Function Ask(ByVal title As String) As String
    Ask = InputBox("Name?", title)
End Function
Sub Main()
    Dim answer As String, later As String
    answer = InputBox("Name?")
    If StrPtr(answer) = 0 Then
        Debug.Print "cancelled " & Len(answer)
    ElseIf answer = "" Then
        Debug.Print "empty"
    Else
        Debug.Print "hello " & answer
    End If
    later = Ask("again")
    Debug.Print StrPtr(later) = 0; StrPtr(InputBox("x")) = 0; StrPtr(Ask("x")) <> 0
End Sub`;

const translate = (source: string) => {
	const { modules, diagnostics } = translateModules([{ name: 'M', kind: 'standard', source }], {
		sourceMap: false,
	});
	return { code: modules[0]?.code ?? '', messages: diagnostics.map((d) => d.message) };
};

describe('StrPtr of an InputBox answer', () => {
	it.each([
		[null, ['cancelled 0', 'TrueTrueFalse']],
		['', ['empty', 'FalseFalseTrue']],
		['Ann', ['hello Ann', 'FalseFalseTrue']],
	])('tells %j apart', async (answer, prints) => {
		const modules = [{ name: 'M', kind: 'standard' as const, source: CANCEL }];
		const ui = { msgBox: () => 1, inputBox: () => answer };
		expect((await runVba(modules, 'Main', { session: { ui } })).output).toEqual(prints);
		const run = await translateAndRun(modules, 'M', 'Main', {}, { ui });
		expect(run.error).toBeNull();
		expect(run.printed).toEqual(prints);
		const back = reverseModules(
			run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
		);
		expect(back.diagnostics).toEqual([]);
		expect(back.modules[0]?.code).toContain('If StrPtr(answer) = 0 Then');
		expect(back.modules[0]?.code).toContain('Dim answer As String');
		const again = back.modules.map((m) => ({ name: m.name, kind: m.kind, source: m.code }));
		expect((await runVba(again, 'Main', { session: { ui } })).output).toEqual(prints);
	});

	it('keeps null only in the variables that need it', () => {
		const { code, messages } = translate(CANCEL);
		expect(messages).toEqual([]);
		expect(code).toContain('let answer: NullableString = null;');
		expect(code).toContain("answer = InputBoxText('Name?');");
		expect(code).toContain('function Ask(title: string): NullableString {');
		expect(code).toContain('StrPtr(answer), 0)');
	});

	it('leaves a project without StrPtr alone', () => {
		const { code } = translate(`Sub Main()
Dim s As String: s = vbNullString: s = InputBox("x")
End Sub`);
		expect(code).toContain("let s: string = '';");
		expect(code).toContain('s = vbNullString;');
		expect(code).toContain("asString(InputBox('x'))");
	});
});

describe('places without the null string or an address', () => {
	it('asks an array of Strings and a Variant for the null string', async () => {
		const source = `Sub Main()
Dim items(2) As String, v As Variant
Debug.Print StrPtr(items(1)) = 0;
items(1) = "a": Debug.Print StrPtr(items(1)) = 0; StrPtr(items(1)) = StrPtr(items(1));
v = "": Debug.Print StrPtr(v) = 0
End Sub`;
		const { code, messages } = translate(source);
		expect(code).toContain('StrPtr(nullText(items, 1))');
		expect(messages).toEqual([]);
		const run = await translateAndRun([{ name: 'M', kind: 'standard', source }], 'M', 'Main');
		expect(run.printed).toEqual(['TrueFalseTrueFalse']);
	});

	// The output of Excel: copies of a Variant lose the null string, Strings and results keep it.
	it('knows that copies hold no null string', async () => {
		const source = `Sub Main()
Dim items As New Collection, d As Object, s As String, k As New Box, o As Object
items.Add vbNullString: items.Add "a"
Debug.Print StrPtr(items(1)) = 0; StrPtr(items(2)) = 0;
Set d = CreateObject("Scripting.Dictionary"): d("k") = vbNullString
Debug.Print StrPtr(d("k")) = 0; StrPtr(IIf(True, vbNullString, "a")) = 0; StrPtr(Choose(1, vbNullString)) = 0
s = items(1): Debug.Print StrPtr(s) = 0;
s = IIf(True, vbNullString, "a"): Debug.Print StrPtr(s) = 0;
s = "": s = CStr(k.Text): Debug.Print StrPtr(s) = 0; StrPtr(CStr(s)) = 0
Set o = k
Debug.Print StrPtr(k.Text) = 0; StrPtr(k.Held) = 0; StrPtr(o.Text) = 0; StrPtr(k.Made()) = 0; StrPtr(o.Made()) = 0
s = "": s = o.Made(): Debug.Print StrPtr(s) = 0;
s = "": s = o.Text: Debug.Print StrPtr(s) = 0
End Sub`;
		const box = `Public Text As String
Public Held As Variant
Public Function Made() As String
End Function
Private Sub Class_Initialize()
Held = vbNullString
End Sub`;
		const modules = [
			{ name: 'M', kind: 'standard' as const, source },
			{ name: 'Box', kind: 'class' as const, source: box },
		];
		const run = await translateAndRun(modules, 'M', 'Main');
		expect(run.result.diagnostics).toEqual([]);
		expect(run.error).toBeNull();
		expect(run.printed).toEqual([
			'FalseFalseFalseFalseFalse',
			'FalseFalseTrueTrue',
			'TrueFalseTrueTrueTrue',
			'TrueTrue',
		]);
	});

	it('reports a default member, where an empty string counts as null', () => {
		const { diagnostics } = translateModules([
			{
				name: 'M',
				kind: 'standard',
				source: 'Sub Main()\nDim k As New Box\nDebug.Print StrPtr(k.Text) = 0\nEnd Sub',
			},
			{
				name: 'Box',
				kind: 'class',
				source:
					'Public Property Get Text() As String\nAttribute Text.VB_UserMemId = 0\nEnd Property',
			},
		]);
		expect(diagnostics.map((d) => d.message)).toEqual([
			expect.stringMatching(/^StrPtr\(k\.Text\): .* an empty string here counts as null$/),
		]);
	});

	it('reports no source of a tracked String that keeps the null string, or never has it', () => {
		const { messages } = translate(`Private Sub Take(s As String)
If StrPtr(s) = 0 Then s = "x"
End Sub
Sub Main()
Dim items(1) As String, v, n As Long, s As String
s = items(0): s = v: s = CStr(v): s = IIf(n, vbNullString, "x")
s = n: s = Trim$(v): s = "x": s = Err.Description
Take items(1): Take s
Debug.Print StrPtr(s) = 0
End Sub`);
		// An element and a Variant keep it.
		expect(messages).toEqual([]);
	});

	it('reports VarPtr of a value', () => {
		const { messages } = translate('Sub Main()\nDim n As Long\nDebug.Print VarPtr(n + 1)\nEnd Sub');
		expect(messages).toEqual([
			'VarPtr(n + 1): the operand is a value, not a variable, an array element or a record field, so every call gives a new address',
		]);
	});
});

describe('the way back', () => {
	it('restores the VBA spelling', () => {
		const source = `Sub Main()
    Dim n As Long, s As String, p As LongPtr
    p = VarPtr(n)
    p = StrPtr(s)
    s = vbNullString
    p = AddressOf Other
End Sub
Sub Other(Optional ByVal x As Long)
    Debug.Print VarPtr(x)
End Sub`;
		const { code } = translate(source);
		const back = reverseModules([{ fileName: 'M.ts', source: code }]);
		expect(back.diagnostics).toEqual([]);
		const text = back.modules[0]?.code ?? '';
		for (const line of [
			'p = VarPtr(n)',
			'p = StrPtr(s)',
			's = vbNullString',
			'p = AddressOf Other',
			'Debug.Print VarPtr(x)',
		])
			expect(text).toContain(`    ${line}\r\n`);
		expect(text).not.toContain('Place');
	});
});
