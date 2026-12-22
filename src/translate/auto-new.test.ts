import { describe, expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';

const score = {
	name: 'Score',
	kind: 'class' as const,
	source: `Private text As String
Private Sub Class_Initialize()
    Debug.Print "init"
End Sub
Public Property Get Label() As String
Attribute Label.VB_UserMemId = 0
    Label = text
End Property
Public Property Let Label(ByVal rhs As String)
    text = rhs
End Property
`,
};

async function check(source: string, lines: string[]) {
	const modules = [
		{ name: 'M', kind: 'standard' as const, source },
		score,
		{
			name: 'Holder',
			kind: 'class' as const,
			source: 'Public Cell As Score\nPrivate Row(2 To 3) As New Score\n',
		},
	];
	const run = await translateAndRun(modules, 'M', 'Main');
	expect(run.result.diagnostics).toEqual([]);
	expect(run.error).toBeNull();
	expect(run.printed).toEqual(lines);
	const back = reverseModules(
		run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(back.diagnostics).toEqual([]);
	expect(await runVba(back.modules, 'Main')).toEqual({ lines, error: null });
	return back.modules.map((m) => m.code).join('\n');
}

describe('As New in translated programs', () => {
	it('uses the declared default property through Object and Variant references', async () => {
		await check(
			`Sub Main()
    Dim s As New Score, o As Object, v As Variant, answer As Variant
    Set o = s
    Set v = o
    o = "via Object"
    answer = v
    Debug.Print answer
    s.Label = "via class"
    answer = o
    Debug.Print answer
End Sub
`,
			['init', 'via Object', 'via class'],
		);
	});

	it('starts a fresh enumeration for every For Each through the member with id -4', async () => {
		const modules = [
			{
				name: 'M',
				kind: 'standard' as const,
				source: `Sub Main()
    Dim bag As New Bag, i As Variant
    For Each i In bag
        Debug.Print i
        Exit For
    Next
    For Each i In bag
        Debug.Print i
    Next
End Sub
`,
			},
			{
				name: 'Bag',
				kind: 'class' as const,
				source: `Private items As New Collection
Private Sub Class_Initialize()
    items.Add "A"
    items.Add "B"
End Sub
Public Function Values() As IUnknown
Attribute Values.VB_UserMemId = -4
    Set Values = items.[_NewEnum]
End Function
`,
			},
		];
		const run = await translateAndRun(modules, 'M', 'Main');
		expect(run.result.diagnostics).toEqual([]);
		expect(run.error).toBeNull();
		expect(run.printed).toEqual(['A', 'A', 'B']);
		const back = reverseModules(
			run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
		);
		expect(back.diagnostics).toEqual([]);
		expect(await runVba(back.modules, 'Main')).toEqual({ lines: run.printed, error: null });
	});

	it('creates independent elements on first read and re-creates a cleared slot', async () => {
		const code = await check(
			`Sub Main()
    Dim cells(2 To 3, 5 To 6) As New Score
    Set cells(2, 5) = Nothing
    Debug.Print "declared"
    cells(2, 5) = "A"
    cells(3, 6) = "B"
    Debug.Print cells(2, 5).Label & cells(3, 6).Label
    Set cells(2, 5) = Nothing
    Debug.Print "cleared"
    Debug.Print "[" & cells(2, 5).Label & "]" & cells(3, 6).Label
End Sub
`,
			['declared', 'init', 'init', 'AB', 'cleared', 'init', '[]B'],
		);
		expect(code).toContain('Dim cells(2 To 3, 5 To 6) As New Score');
		expect(code).toContain('Private Row(2 To 3) As New Score');
	});

	it('uses the same lazy cell in With, module scope and ByRef writes', async () => {
		const code = await check(
			`Private sharedScore As New Score
Sub ClearScore(ByRef item As Score)
    Set item = Nothing
End Sub
Sub Main()
    Dim local As New Score
    Debug.Print "declared"
    With local
        .Label = "first"
        Debug.Print .Label
    End With
    ClearScore local
    Debug.Print "cleared"
    Debug.Print "[" & local.Label & "]"
    sharedScore = "module"
    Debug.Print sharedScore.Label
End Sub
`,
			['declared', 'init', 'first', 'cleared', 'init', '[]', 'init', 'module'],
		);
		expect(code).toContain('Private sharedScore As New Score');
		expect(code).toContain('Dim local As New Score');
	});

	it('writes through a public object field without replacing its reference', async () => {
		const code = await check(
			`Sub Main()
    Dim h As Holder, original As Score, source As Score
    Set h = New Holder
    Set original = New Score
    Set source = New Score
    source.Label = "changed"
    Set h.Cell = original
    h.Cell = source
    Debug.Print original.Label
    source.Label = "different"
    Debug.Print h.Cell.Label
End Sub
`,
			['init', 'init', 'changed', 'changed'],
		);
		expect(code).toContain('Set h.Cell = original');
		expect(code).toContain('    h.Cell = source');
	});
});
