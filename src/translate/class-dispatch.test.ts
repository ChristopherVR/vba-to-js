import { expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';

/** Exercise the same project before translation, in emitted TS and after reversing the TS. */
async function check(source: string, classes: Record<string, string>, lines: string[]) {
	const modules = [
		{ name: 'M', kind: 'standard' as const, source },
		...Object.entries(classes).map(([name, source]) => ({ name, kind: 'class' as const, source })),
	];
	const originals = modules.map(({ name, kind, source }) => ({
		name,
		kind,
		code: source,
		fileName: name + (kind === 'class' ? '.cls' : '.bas'),
		diagnostics: [],
	}));
	const expected = await runVba(originals, 'Main');
	expect(expected).toEqual({ lines, error: null });
	const run = await translateAndRun(modules, 'M', 'Main');
	expect(run.result.diagnostics).toEqual([]);
	expect({ lines: run.printed, error: run.error }).toEqual(expected);
	const back = reverseModules(
		run.result.modules.map(({ fileName, code }) => ({ fileName, source: code })),
	);
	expect(back.diagnostics).toEqual([]);
	expect(await runVba(back.modules, 'Main')).toEqual(expected);
	return back.modules.map((m) => m.code).join('\n');
}

it('dispatches indexed default Get, Let and Set through class, Object and Variant references', async () => {
	await check(
		`Function Trace(ByVal msg As String) As Long
    Debug.Print msg
    Trace = 1
End Function
Sub Main()
    Dim b As New Bag, late As Object, obj As New Cell, v As Variant
    Set late = b
    Set v = b
    b(Trace("index")) = Trace("value")
    Debug.Print CStr(late(1))
    Set b(2) = obj
    Debug.Print late(2) Is obj
    Set late(2) = Nothing
    Debug.Print v(2) Is Nothing
    Set v(2) = obj
    Debug.Print b(2) Is obj
End Sub`,
		{
			Bag: `Private content As Variant
Private child As Cell
Public Property Get Element(ByVal key As Long) As Variant
Attribute Element.VB_UserMemId = 0
    If key = 2 Then
        Set Element = child
    Else
        Element = content
    End If
End Property
Public Property Let Element(ByVal key As Long, ByVal rhs As Variant)
    content = rhs
End Property
Public Property Set Element(ByVal key As Long, ByVal rhs As Cell)
    Set child = rhs
End Property`,
			Cell: 'Public Text As String\n',
		},
		['index', 'value', '1', 'True', 'True', 'True'],
	);
});

it('reads through a missing default Let but never calls the getter for a missing Set', async () => {
	await check(
		`Sub Main()
    Dim b As New Bag, late As Object
    Set late = b
    On Error Resume Next
    late(2) = 1
    Debug.Print CStr(Err.Number)
    Err.Clear
    Set late(3) = Nothing
    Debug.Print CStr(Err.Number)
End Sub`,
		{
			Bag: `Public Property Get Entry(ByVal n As Long) As Long
Attribute Entry.VB_UserMemId = 0
    Debug.Print "read"
    Entry = n
End Property`,
		},
		['read', '451', '451'],
	);
});
