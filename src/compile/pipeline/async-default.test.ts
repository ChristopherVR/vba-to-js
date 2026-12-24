// Every place that reads a default member: the same result whether a host object answers at once or
// later, or the member is a class's Property Get.
import { describe, expect, it } from 'vitest';
import { hostClass, vLng, type Value } from 'vba-interpreter/runtime';
import type { CompileOptions } from '../index';
import { DEBUGGED, runVba } from '../test-support/run-vba';

type Kind = 'host' | 'async host' | 'class';

const THREE = {
	name: 'Three',
	kind: 'class' as const,
	source:
		'Public Property Get Value() As Long\nAttribute Value.VB_UserMemId = 0\nValue = 3\nEnd Property',
};

async function run(body: string, kind: Kind, options: Partial<CompileOptions> = {}) {
	const cell = hostClass({
		name: 'Cell',
		defaultMember: 'Value',
		members: {
			Value: { get: () => (kind === 'host' ? vLng(3) : Promise.resolve<Value>(vLng(3))) },
		},
	})({});
	const set = kind === 'class' ? 'Dim Cell As New Three\n' : '';
	const { result, output } = await runVba(
		[
			{ name: 'M', kind: 'standard', source: `${PROCEDURES}Sub Main()\n${set}${body}\nEnd Sub\n` },
			THREE,
			ADDER,
		],
		'Main',
		kind === 'class'
			? options
			: { ...options, globals: { Cell: { ...cell, async: kind === 'async host' } } },
	);
	return { output, error: result.error?.number };
}

const STATEMENTS = [
	'Debug.Print Cell; Tab(Cell + 6); 1; Spc(Cell); 2',
	'Debug.Print Tab(Cell); 1; Spc(Cell); 2',
	'ReDim a(Cell): Debug.Print UBound(a)',
	'ReDim a(Cell To 5): Debug.Print LBound(a)',
	'Dim a(5) As Long: a(Cell) = Cell: Debug.Print a(3)',
	'Dim a(5, 5): a(Cell, Cell) = Cell: Debug.Print a(3, 3); a(Cell, 3)',
	'Dim n: For n = Cell To Cell + 2 Step Cell: Debug.Print n: Next',
	'Dim n As Long: For n = 1 To Cell: Debug.Print n: Next',
	'Select Case Cell: Case 1 To 2: Debug.Print 1: Case Cell: Debug.Print 2: End Select',
	'Select Case 3: Case Is > Cell: Debug.Print 1: Case Cell To 9: Debug.Print 2: End Select',
	'Dim s As String: s = "abcdef": Mid(s, Cell, Cell) = "xyz": Debug.Print s',
	'Dim s As String * 5: s = Cell: Debug.Print s & "|": LSet s = Cell: RSet s = Cell: Debug.Print s',
	'On Cell GoTo A, B, C',
	'On Error Resume Next: Error Cell: Debug.Print Err.Number',
	'On Error Resume Next: Err.Raise Cell: Debug.Print Err.Number',
	'Dim n As Integer: n = 1: Do While n < Cell: n = n + 1: Loop: Debug.Print n: While n > Cell: Wend',
	'If Cell Then Debug.Print 1 Else Debug.Print 2',
	'If Not Cell = 3 Then Debug.Print 1 Else Debug.Print Not Cell; -Cell; Cell ^ Cell; Cell Like "3"',
	'Dim c As New Collection: c.Add 5, "k": c.Add 6: c.Add 7: Debug.Print c(Cell); c.Item(Cell)',
	'Dim d As Object: Set d = CreateObject("Scripting.Dictionary"): d(3) = Cell: Debug.Print d(3)',
	'Debug.Print Join(Array(Cell, 1), "-"); Cell & Cell; Array(4, 5, 6, 7)(Cell)',
	'Dim v As Variant: v = Cell: Debug.Print v; TypeName(v)',
	'Debug.Print Assert(Cell): Debug.Print 2',
	'Debug.Assert Cell: Debug.Print 1',
	'Static s As Date: s = Cell: Debug.Print s: Dim b() As Byte: b = CStr(Cell): Debug.Print UBound(b)',
];

// A class variable given to `ByVal n As Long` does not compile.
const CALLS = [
	'Dim i: For i = 1 To 3: Set i = Cell: Debug.Print TypeName(i): Next: Debug.Print i',
	'Debug.Print Twice(Cell); Named(n:=Cell); Twice((Cell))',
	'Dim v, o As Object: Set o = New Adder: Set v = Cell: Dim n As Long: n = v: o.Bump n: Debug.Print n',
	'Twice(Cell) = Cell: Debug.Print stored',
];

const PROCEDURES = `Dim stored
Property Get Twice(ByVal n As Long) As String: Twice = n * 2: End Property
Property Let Twice(ByVal n As Long, ByVal s As String): stored = s & n: End Property
Function Named(Optional s, Optional n As Integer) As Integer: Named = n: End Function
`;
const ADDER = {
	name: 'Adder',
	kind: 'class' as const,
	source: 'Sub Bump(n As Long): n = n + 1: End Sub',
};

describe('a default member read as a value', () => {
	it.each([
		...STATEMENTS,
		'Debug.Print Len(Cell); CStr(Cell); Left("abcdef", Cell); Int(Cell); Format(Cell, "0.00")',
		'Debug.Print IsNumeric(Cell); VarType(Cell); IsEmpty(Cell); IsObject(Cell); Round(Cell, Cell)',
		'Debug.Print IIf(Cell, "y", "n"); Switch(Cell - 3, "a", Cell, "b"); Choose(Cell, 1, 2, 9)',
		'Debug.Print TypeName(Choose(1, Cell)) = TypeName(Cell); Error(Cell); LBound(Array(1), Cell - 2)',
	])('%s', async (statement) => {
		const body = `${statement.replace('Assert(Cell)', 'Abs(Cell)')}
Exit Sub
A: Debug.Print "A": Exit Sub
B: Debug.Print "B": Exit Sub
C: Debug.Print "C"`;
		const sync = await run(body, 'host');
		expect(sync.output.length).toBeGreaterThan(0);
		expect(await run(body, 'async host')).toEqual(sync);
		expect(await run(body, 'class')).toEqual(sync);
		expect(await run(body, 'async host', DEBUGGED)).toEqual(sync);
	});
});

describe('a default member read by a typed parameter or a loop', () => {
	it.each(CALLS)('%s', async (statement) => {
		const sync = await run(statement, 'host');
		expect(sync.error).toBeUndefined();
		expect(sync.output.length).toBeGreaterThan(0);
		expect(await run(statement, 'async host')).toEqual(sync);
		expect(await run(statement, 'async host', DEBUGGED)).toEqual(sync);
	});
});

it('a class read in a procedure that calls nothing itself', async () => {
	const { output, result } = await runVba([
		{
			name: 'M',
			kind: 'standard',
			source: `Function Size(v As Variant) As Long
Size = Len(v)
End Function
Function Width(o As Object) As Long
Dim c As New Collection, a(9)
c.Add 1: c.Add 2: c.Add 7: a(3) = 4
Width = Int(o) + c(o) + Val(CStr(a(o)))
End Function
Sub Main()
Debug.Print Size(New Three); Width(New Three)
On Error Resume Next
Err.Number = New Three: Debug.Print Err.Number
End Sub`,
		},
		THREE,
	]);
	expect(result.error).toBeUndefined();
	expect(output).toEqual([' 1  14 ', ' 3 ']);
});
