import { expect, it } from 'vitest';
import { printed as compiledOutput } from '../compile/test-support/run-vba';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';
import { check } from './test-support/check-dispatch';
import { translateModules } from './index';

const modules = [
	{
		name: 'Sizes',
		kind: 'standard',
		source: `Option Explicit
Public Const BaseWidth As Long = 3`,
	},
	{
		name: 'Probes',
		kind: 'standard',
		source: `Option Explicit
Private Const CodeWidth As Long = Sizes.BaseWidth + 1
Private Type Pair
    Code As String * CodeWidth
    Part As String * BaseWidth
End Type
Private Saved As String * CodeWidth
Public Sub Main()
    Const LocalWidth As Long = 2
    Dim localText As String * LocalWidth
    Dim labels(1 To 2) As String * LocalWidth
    Dim item As Pair
    item.Code = "XYZ"
    item.Part = "ABCDE"
    labels(1) = "X"
    localText = "ABC"
    Saved = "Z"
    Debug.Print Len(item) & "|" & item.Code & "|" & item.Part & "|" & Saved & "|" & localText & "|" & labels(1) & "|" & Len(labels(2))
End Sub`,
	},
] as const;

// Excel 16.0.20625 on Windows, returning the same concatenation from a Function.
const lines = ['7|XYZ |ABC|Z   |AB|X |2'];
it('resolves procedure and module constants for fixed strings and UDT fields', async () => {
	expect(
		await runVba(
			modules.map((m) => ({ ...m, fileName: m.name + '.bas', code: m.source, diagnostics: [] })),
			'Main',
		),
	).toEqual({ lines, error: null });
	expect(await compiledOutput(modules)).toEqual(lines);
});
it('retains named lengths through TS and reverse', async () => {
	const run = await translateAndRun(modules, 'Probes', 'Main');
	expect(run.result.diagnostics, run.result.modules[1]?.code).toEqual([]);
	expect(run.error, run.result.modules[1]?.code).toBeNull();
	expect(run.printed).toEqual(lines);
	const back = reverseModules(
		run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(back.diagnostics).toEqual([]);
	const code = back.modules.find((m) => m.name === 'Probes')!.code;
	expect(code).toContain('Code As String * CodeWidth');
	expect(code).toContain('Part As String * BaseWidth');
	expect(code).toContain('labels(1 To 2) As String * LocalWidth');
	expect(await runVba(back.modules, 'Main')).toEqual({ lines, error: null });
});

it('keeps procedure constants scoped across Static and ByRef storage and error handlers', async () => {
	const code = await check(
		`Option Explicit
Private Const N As Long = 5
Private p As String * N
Private Sub Change(ByRef s As String)
    s = "abcdef"
End Sub
Private Sub Tick()
    Const K As Long = 2
    Const N As Long = K + 1
    Static saved As String * N
    Dim other As String * N
    On Error Resume Next
    Debug.Print Asc(saved) & ":" & Len(saved)
    saved = "xyz!"
    p = "abcd"
    Change other
    Debug.Print "[" & saved & "][" & other & "][" & p & "]"
End Sub
Sub Main()
    Tick
    Tick
End Sub`,
		{},
		['0:3', '[xyz][abc][abcd ]', '120:3', '[xyz][abc][abcd ]'],
	);
	expect(code).toContain('Static saved As String * N');
});

it('retains declared widths through class fields and coerces constants to Long', async () => {
	const code = await check(
		`Option Explicit
Sub Main()
    Const CharCount = 3
    Dim text As String * CharCount
    Dim c As New Badge
    text = "ABCDEF"
    Debug.Print c.Label(text)
End Sub`,
		{
			Badge: `Option Explicit
Private Const FieldWidth As Double = 2.5
Private s As String * FieldWidth
Public Function Label(ByVal value As String) As String
    s = value
    Label = "[" & s & "]"
End Function`,
		},
		['[AB]'],
	);
	expect(code).toContain('Private s As String * FieldWidth');
});

it('does not treat a variable or an arbitrary expression as a constant name', () => {
	for (const width of ['mutable', '2 + 3', 'Sizes.BaseWidth']) {
		const result = translateModules(
			[
				modules[0],
				{
					name: 'M',
					kind: 'standard',
					source: `Sub Main()
    Dim mutable As Long
    Dim t As String * ${width}
End Sub`,
				},
			],
			{ helpers: 'import' },
		);
		expect(result.diagnostics.some((d) => d.message.includes('fixed-length string'))).toBe(true);
	}
});

it('uses the owner’s private width on a public record in another module', async () => {
	const inputs = [
		{
			name: 'Sizes',
			kind: 'standard',
			source: `Private Const Unit As Long = 2
Private Const FieldWidth As Long = Unit + 1
Public Type Row
    Code As String * FieldWidth
End Type`,
		},
		{
			name: 'M',
			kind: 'standard',
			source: `Private Const FieldWidth As Long = 7
Public Sub Main()
    Dim item As Row
    item.Code = "abcde"
    Debug.Print item.Code & ":" & Len(item)
End Sub`,
		},
	] as const;
	const run = await translateAndRun(inputs, 'M', 'Main');
	expect(run.result.diagnostics, run.result.modules[1]?.code).toEqual([]);
	expect(run.error).toBeNull();
	expect(run.printed).toEqual(['abc:3']);
	expect(await compiledOutput(inputs)).toEqual(run.printed);
	const back = reverseModules(
		run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(back.diagnostics).toEqual([]);
	expect(await runVba(back.modules, 'Main')).toEqual({ lines: run.printed, error: null });
});
