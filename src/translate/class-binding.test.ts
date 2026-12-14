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
