import { expect, it } from 'vitest';
import type { VbaModuleInput } from '../front/project';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';

async function check(source: string, classes: VbaModuleInput[], lines: string[]) {
	const run = await translateAndRun(
		[{ name: 'M', kind: 'standard', source }, ...classes],
		'M',
		'Main',
	);
	expect(run.result.diagnostics).toEqual([]);
	expect(run.error).toBeNull();
	expect(run.printed).toEqual(lines);
	const back = reverseModules(
		run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(back.diagnostics).toEqual([]);
	expect(await runVba(back.modules, 'Main')).toEqual({ lines, error: null });
}

it('limits Friend to early calls and passes field values to writable ByRef parameters', async () => {
	await check(
		`Sub Main()
    Dim early As New Counter, late As Object
    Set late = early
    early.Start
    On Error Resume Next
    late.Start
    Debug.Print CStr(Err.Number)
    On Error GoTo 0
    early.Increment early.Count
    late.Increment late.Count
    Debug.Print CStr(early.Count)
End Sub
`,
		[
			{
				name: 'Counter',
				kind: 'class',
				source: `Public Count As Long
Friend Sub Start()
    Count = 5
    Debug.Print "started"
End Sub
Public Sub Increment(ByRef n As Variant)
    n = n + 1
    Debug.Print CStr(n)
End Sub
`,
			},
		],
		['started', '438', '6', '6', '5'],
	);
});

it('evaluates indexed property arguments in binding order and dispatches both accessors', async () => {
	await check(
		`Function Trace(ByVal label As String) As String
    Debug.Print label
    Trace = label
End Function
Sub Main()
    Dim early As New Entry, late As Object
    Set late = early
    early.Text(Trace("a")) = Trace("first")
    Debug.Print late.Text("a")
    late.Text(Trace("b")) = Trace("second")
    Debug.Print early.Text("b")
End Sub
`,
		[
			{
				name: 'Entry',
				kind: 'class',
				source: `Private stored As String
Public Property Get Text(ByVal key As String) As String
    Text = key & stored
End Property
Public Property Let Text(ByVal key As String, ByVal nextValue As String)
    stored = key & nextValue
End Property
`,
			},
		],
		['first', 'a', 'aafirst', 'b', 'second', 'bbsecond'],
	);
});

it('shares a lazy predeclared instance across procedures while New makes a separate instance', async () => {
	await check(
		`Sub Main()
    Debug.Print "start"
    Options.Title = "global"
    ShowTitle
    Dim local As New Options
    local.Title = "local"
    Debug.Print local.Title
    ShowTitle
End Sub
Private Sub ShowTitle()
    Debug.Print Options.Describe()
End Sub
`,
		[
			{
				name: 'Options',
				kind: 'class',
				source: `Attribute VB_PredeclaredId = True
Public Title As String
Private Sub Class_Initialize()
    Debug.Print "init"
End Sub
Public Function Describe() As String
    Describe = Title
End Function
`,
			},
		],
		['start', 'init', 'global', 'init', 'local', 'global'],
	);
});

it('keeps private interface implementations off late-bound Object references to the same instance', async () => {
	await check(
		`Sub Main()
    Dim obj As New Book, typed As ITitle, late As Object
    Set typed = obj
    Set late = obj
    typed.Title = "saved"
    Debug.Print typed.Title
    Debug.Print typed.Describe()
    On Error Resume Next
    Debug.Print late.Describe()
    Debug.Print CStr(Err.Number)
    Err.Clear
    Debug.Print late.Title
    Debug.Print CStr(Err.Number)
    Err.Clear
    late.Title = "other"
    Debug.Print CStr(Err.Number)
    Debug.Print late.Visible()
End Sub
`,
		[
			{
				name: 'ITitle',
				kind: 'class',
				source: `Public Property Get Title() As String
End Property
Public Property Let Title(ByVal value As String)
End Property
Public Function Describe() As String
End Function
`,
			},
			{
				name: 'Book',
				kind: 'class',
				source: `Implements ITitle
Private text As String
Private Property Get ITitle_Title() As String
    ITitle_Title = text
End Property
Private Property Let ITitle_Title(ByVal value As String)
    text = value
End Property
Private Function ITitle_Describe() As String
    ITitle_Describe = "book " & text
End Function
Public Function Visible() As String
    Visible = text
End Function
`,
			},
		],
		['saved', 'book saved', '438', '438', '438', 'saved'],
	);
});
