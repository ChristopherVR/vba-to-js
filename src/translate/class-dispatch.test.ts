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

it.each([false, true])(
	'keeps independent interface slots and a public class method (indexed: %s)',
	async (indexed) => {
		const get = indexed ? 'ByVal key As Long' : '';
		const put = indexed ? 'ByVal key As Long, ' : '';
		const at = indexed ? '(1)' : '';
		const named = indexed ? '(key:=1)' : '';
		const contract = `Public Function Describe(ByVal arg As String) As String
End Function
Public Property Get Label(${get}) As String
End Property
Public Property Let Label(${put}ByVal value As String)
End Property`;
		const back = await check(
			`Sub Main()
    Dim a As ILeft, b As IRight, obj As New Both, late As Object
    Set a = obj
    Set b = obj
    Set late = obj
    a.Label${named} = "A"
    b.Label${at} = "B"
    Debug.Print a.Label${at}
    Debug.Print b.Label${at}
    Debug.Print a.Describe("left")
    Debug.Print b.Describe("right")
    Debug.Print obj.Describe("direct")
    Debug.Print late.Describe("late")
    Debug.Print a Is b
End Sub`,
			{
				ILeft: contract,
				IRight: contract,
				Both: `Implements ILeft
Implements IRight
Private leftName As String
Private rightName As String
Public Function Describe(ByVal arg As String) As String
    Describe = "own " & arg
End Function
Private Function ILeft_Describe(ByVal arg As String) As String
    ILeft_Describe = "left " & arg
End Function
Private Function IRight_Describe(ByVal arg As String) As String
    IRight_Describe = "right " & arg
End Function
Private Property Get ILeft_Label(${get}) As String
    ILeft_Label = leftName
End Property
Private Property Let ILeft_Label(${put}ByVal value As String)
    leftName = value
End Property
Private Property Get IRight_Label(${get}) As String
    IRight_Label = rightName
End Property
Private Property Let IRight_Label(${put}ByVal value As String)
    rightName = value
End Property`,
			},
			['A', 'B', 'left left', 'right right', 'own direct', 'own late', 'True'],
		);
		expect(back).toContain('Private Function ILeft_Describe(');
		expect(back).toContain('Private Function IRight_Describe(');
		expect(back).toContain('Public Function Describe(');
		expect(back).not.toContain('ILeft$');
	},
);

it('preserves interface argument order, omitted defaults and positional ByRef storage', async () => {
	const back = await check(
		`Function Trace(ByVal text As String) As String
    Debug.Print text
    Trace = text
End Function
Sub Relay(ByRef n As Long, ByVal api As ICounter)
    api.Bump n
End Sub
Sub Main()
    Dim c As New Counter, api As ICounter, x As Long
    Set api = c
    x = 2
    api.Bump x
    Relay x, api
    Debug.Print api.Combine(second:=Trace("right"), first:=Trace("left"))
    api.Bump x, delta:=4
    Debug.Print CStr(x)
    api.Bump delta:=3, number:=x
    api.Bump (x)
    Debug.Print CStr(x)
End Sub`,
		{
			ICounter: `Public Sub Bump(ByRef number As Long, Optional ByVal delta As Long = 1)
End Sub
Public Function Combine(ByVal first As String, ByVal second As String) As String
End Function`,
			Counter: `Implements ICounter
Private Sub ICounter_Bump(ByRef number As Long, Optional ByVal delta As Long = 1)
    number = number + delta
    Debug.Print "during " & number
End Sub
Private Function ICounter_Combine(ByVal first As String, ByVal second As String) As String
    ICounter_Combine = first & second
End Function`,
		},
		[
			'during 3',
			'during 4',
			'right',
			'left',
			'leftright',
			'during 8',
			'8',
			'during 11',
			'during 9',
			'8',
		],
	);
	expect(back).toContain('api.Combine(second:=Trace("right"), first:=Trace("left"))');
	expect(back).toContain('api.Bump delta:=3, number:=x');
});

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
