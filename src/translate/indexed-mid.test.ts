import { expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { translateModules } from './index';
import { translateAndRun } from './test-support/run';

it('uses one checked array element for both the read and write in Mid and MidB', async () => {
	// Observed in desktop Excel: subscripts, start, length (if supplied), then replacement.
	const source = `Option Explicit
Private seq As String
Private Function Part(ByVal tag As String, ByVal number As Long) As Long
    seq = seq & tag
    Part = number
End Function
Private Function Replacement() As String
    seq = seq & "v"
    Replacement = "Z"
End Function
Public Function Probe() As String
    Dim a(1 To 2) As String, m(1 To 2, 1 To 2) As String
    a(1) = "abc"
    a(2) = "def"
    m(1, 2) = "ghi"
    Mid(a(Part("i", 1)), Part("s", 2), Part("l", 1)) = Replacement()
    Probe = seq & "|" & a(1) & "|" & a(2)
    seq = ""
    MidB(m(Part("i", 1), Part("j", 2)), Part("s", 3)) = Replacement()
    Probe = Probe & "|" & seq & "|" & m(1, 2)
End Function
Public Sub Main()
    Debug.Print Probe()
End Sub`;
	const result = await translateAndRun([{ name: 'M', kind: 'standard', source }], 'M', 'Main');
	expect(result.result.diagnostics).toEqual([]);
	expect(result.error).toBeNull();
	expect(result.printed).toEqual(['islv|aZc|def|ijsv|gZi']);
	const back = reverseModules(
		result.result.modules.map(({ fileName, code }) => ({ fileName, source: code })),
	);
	expect(back.diagnostics).toEqual([]);
	expect(back.modules[0]?.code).toContain(
		'Mid(a(Part("i", 1)), Part("s", 2), Part("l", 1)) = Replacement',
	);
	expect(back.modules[0]?.code).toContain(
		'MidB(m(Part("i", 1), Part("j", 2)), Part("s", 3)) = Replacement',
	);
});

it('checks the array slot before evaluating replacement and reads it after replacement', async () => {
	// Excel observed "sv|XQZ|:9": an invalid slot skips both remaining expressions.
	const source = `Option Explicit
Private a(1 To 2) As String
Private seq As String
Private Function Start() As Long
    seq = seq & "s"
    Start = 2
End Function
Private Function Replacement() As String
    seq = seq & "v"
    a(1) = "XYZ"
    Replacement = "Q"
End Function
Public Sub Main()
    a(1) = "abc"
    Mid(a(1), Start()) = Replacement()
    Debug.Print seq & "|" & a(1)
    seq = ""
    On Error Resume Next
    Mid(a(3), Start()) = Replacement()
    Debug.Print seq & ":" & Err.Number
End Sub`;
	const { printed, error } = await translateAndRun(
		[{ name: 'M', kind: 'standard', source }],
		'M',
		'Main',
	);
	expect(error).toBeNull();
	expect(printed).toEqual(['sv|XQZ', ':9']);
});

it('reports a target that is a call instead of writing code that does not parse', () => {
	const source = `Sub Main()
    Dim o As Object
    Set o = New C
    Mid(o.S, 2, 1) = "x"
    LSet o.S = "ab"
    Mid(o.S(1), 1, 1) = "x"
    ReDim o.S(2)
    For o.S = 1 To 2: Next
    For Each o.S In Array(1, 2): Next
End Sub`;
	for (const async of [false, true]) {
		const { modules, diagnostics } = translateModules(
			[
				{ name: 'M', kind: 'standard', source },
				{ name: 'C', kind: 'class', source: 'Public S As String' },
			],
			{ async },
		);
		expect(modules[0]?.code).toContain(`notTranslated('Mid(o.S, 2, 1) = "x"')`);
		expect(modules[0]?.code).toContain(`notTranslated('LSet o.S = "ab"')`);
		// The binder reports the ones that are compile errors in VBA.
		expect(diagnostics.filter((d) => d.code === 'unsupported')).toHaveLength(6);
		const back = reverseModules(modules.map(({ fileName, code }) => ({ fileName, source: code })));
		expect(back.diagnostics).toEqual([]);
		expect(back.modules[0]?.code).toContain('LSet o.S = "ab"');
	}
});
