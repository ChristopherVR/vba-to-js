import { describe, expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateModules } from './index';
import { translateAndRun } from './test-support/run';

const trace = `Public Tag As String
Public Fail As Boolean
Private Sub Class_Initialize()
    Debug.Print "new"
End Sub
Private Sub Class_Terminate()
    Debug.Print "release " & Tag
    If Fail Then Err.Raise 6001
End Sub
`;

async function run(source: string, klass = trace, owner?: string) {
	const result = await translateAndRun(
		[
			{ name: 'M', kind: 'standard', source },
			{ name: 'Trace', kind: 'class', source: klass },
			...(owner === undefined ? [] : [{ name: 'Owner', kind: 'class' as const, source: owner }]),
		],
		'M',
		'Main',
	);
	expect(result.error).toBeNull();
	const back = reverseModules(
		result.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(back.diagnostics).toEqual([]);
	return { printed: result.printed, reversed: back.modules };
}

describe('Class_Terminate of confined locals', () => {
	it('releases a temporary result after its caller uses the value, even without a local', async () => {
		const { printed, reversed } = await run(`Function Make() As Trace
    Set Make = New Trace
    Make.Tag = "tmp"
End Function
Sub Main()
    Debug.Print Make().Tag
    Debug.Print "done"
End Sub
`);
		expect(printed).toEqual(['new', 'tmp', 'release tmp', 'done']);
		expect(await runVba(reversed, 'Main')).toEqual({ lines: printed, error: null });
	});

	it('holds aliases through a nested dictionary and a collection until the last reference goes', async () => {
		const { printed, reversed } = await run(`Sub Main()
    Dim t As New Trace, d As Object, c As New Collection
    t.Tag = "owned"
    Set d = CreateObject("Scripting.Dictionary")
    d.Add "x", t
    c.Add d
    Set d = Nothing
    Set t = Nothing
    Debug.Print "held"
    c.Remove 1
    Debug.Print "done"
End Sub
`);
		expect(printed).toEqual(['new', 'held', 'release owned', 'done']);
		expect(await runVba(reversed, 'Main')).toEqual({ lines: printed, error: null });
	});

	it('does not instantiate an unused As New local on exit', async () => {
		const { printed, reversed } = await run(`Sub Main()
    Dim unused As New Trace
    Debug.Print "done"
End Sub
`);
		expect(printed).toEqual(['done']);
		expect(reversed[0]?.code).toContain('Dim unused As New Trace');
	});

	it('does not terminate callers when a callee executes End', async () => {
		const result = await translateAndRun(
			[
				{
					name: 'M',
					kind: 'standard',
					source: `Sub Halt()
    End
End Sub
Sub Main()
    Dim t As New Trace
    t.Tag = "caller"
    Halt
End Sub
`,
				},
				{ name: 'Trace', kind: 'class', source: trace },
			],
			'M',
			'Main',
		);
		expect(result.error).toBeTruthy();
		expect(result.printed).toEqual(['new']);
	});

	it('releases replacements and used array slots in order without creating unused instances', async () => {
		const { printed, reversed } = await run(`Sub Main()
    Dim item As New Trace
    Dim slots(2 To 4) As New Trace
    item.Tag = "first"
    Set item = Nothing
    Debug.Print "cleared"
    item.Tag = "second"
    slots(3).Tag = "slot"
End Sub
`);
		expect(printed).toEqual([
			'new',
			'release first',
			'cleared',
			'new',
			'new',
			'release slot',
			'release second',
		]);
		expect(await runVba(reversed, 'Main')).toEqual({ lines: printed, error: null });
	});

	it('creates the replacement before releasing the old instance and exits on an unhandled error', async () => {
		const { printed, reversed } = await run(`Sub Fails()
    Dim t As Trace
    Set t = New Trace
    t.Tag = "old"
    Set t = New Trace
    t.Tag = "new"
    t.Fail = True
    Err.Raise 5
End Sub
Sub Main()
    On Error GoTo handler
    Fails
    Exit Sub
handler:
    Debug.Print "caught " & Err.Number
End Sub
`);
		expect(printed).toEqual(['new', 'new', 'release old', 'release new', 'caught 5']);
		expect(await runVba(reversed, 'Main')).toEqual({ lines: printed, error: null });
	});

	it('leaves an instance alive when a variable was returned, passed or copied', async () => {
		const { printed } = await run(`Private saved As Trace
Sub Save(ByVal t As Trace)
    Set saved = t
End Sub
Function Make() As Trace
    Dim a As New Trace
    a.Tag = "returned"
    Set Make = a
End Function
Sub Main()
    Dim b As New Trace, c As Trace
    Set c = Make()
    Debug.Print c.Tag
    b.Tag = "kept"
    Save b
    Set b = Nothing
    Debug.Print saved.Tag
End Sub
`);
		expect(printed.slice(0, 4)).toEqual(['new', 'returned', 'new', 'kept']);
	});

	it('does not assume Class_Initialize keeps Me private', async () => {
		const { printed } = await run(
			`Public saved As Trace
Sub Main()
    Dim t As New Trace
    t.Tag = "kept"
    Set t = Nothing
    Debug.Print saved.Tag
End Sub
`,
			trace.replace('Debug.Print "new"', 'Set saved = Me'),
		);
		expect(printed).toEqual(['kept']);
	});
});

describe('Class_Terminate of objects that outlive a call', () => {
	it('terminates what module variables, fields, statics and arrays drop', async () => {
		const { printed, reversed } = await run(
			`Private saved As Trace
Private list(1 To 2) As Trace
Function Make(ByVal name As String) As Trace
    Set Make = New Trace
    Make.Tag = name
End Function
Sub Main()
    Static kept As Trace
    Set saved = Make("a")
    Set saved = Make("b")
    Set list(1) = Make("c")
    Set kept = Make("outer")
    Set kept.Inner = Make("inner")
    Erase list
    Set saved = Nothing
    Set kept = Nothing
    Debug.Print "done"
End Sub
`,
			trace
				.replace('Debug.Print "new"', '')
				.replace('Public Fail', 'Public Inner As Trace\nPublic Fail'),
		);
		expect(printed).toEqual([
			'release a',
			'release c',
			'release b',
			'release outer',
			'release inner',
			'done',
		]);
		expect(await runVba(reversed, 'Main')).toEqual({ lines: printed, error: null });
	});

	it('never terminates a cycle, as VBA does not, until it is broken', async () => {
		const klass = trace
			.replace('Debug.Print "new"', '')
			.replace('Public Fail', 'Public Inner As Trace\nPublic Fail');
		const { printed, reversed } = await run(
			`Sub Cycle(ByVal cut As Boolean)
    Dim a As New Trace, b As New Trace
    a.Tag = "a"
    b.Tag = "b"
    Set a.Inner = b
    Set b.Inner = a
    If cut Then Set b.Inner = Nothing
End Sub
Sub Main()
    Cycle False
    Debug.Print "leaked"
    Cycle True
    Debug.Print "done"
End Sub
`,
			klass,
		);
		expect(printed).toEqual(['leaked', 'release a', 'release b', 'done']);
		expect(await runVba(reversed, 'Main')).toEqual({ lines: printed, error: null });
	});

	it('leaves what a ByRef cell of JavaScript holds to JavaScript', async () => {
		const source = `Public Sub Main(ByRef made As Trace, ByRef old As Trace)
    Set made = New Trace
    made.Tag = "made"
    Set old = New Trace
    old.Tag = "first"
    Set old = Nothing
    Debug.Print "end"
End Sub
`;
		const klass = `Public Tag As String
Private Sub Class_Terminate()
    Debug.Print "release " & Tag
End Sub
`;
		const cells = [{ value: null as { Tag: string } | null }, { value: null }] as const;
		const modules = [
			{ name: 'M', kind: 'standard' as const, source },
			{ name: 'Trace', kind: 'class' as const, source: klass },
		];
		const { printed, error } = await translateAndRun(modules, 'M', 'Main', {}, {}, {}, cells);
		expect(error).toBeNull();
		expect(printed).toEqual(['end']);
		expect(cells[0].value?.Tag).toBe('made');
		expect(cells[1].value).toBeNull();
	});

	it('leaves projects without a Class_Terminate as they were', () => {
		const modules = [
			{
				name: 'M',
				kind: 'standard' as const,
				source: 'Public saved As Trace\nSub Main()\n    Set saved = New Trace\nEnd Sub\n',
			},
			{ name: 'Trace', kind: 'class' as const, source: 'Public Tag As String\n' },
		];
		const code = translateModules(modules)
			.modules.map((m) => m.code)
			.join('\n');
		expect(code).not.toMatch(/moduleObjects|beginObjects|syncObjects|@vba:owned/);
	});

	it('counts an object that a procedure stores in an undeclared name', async () => {
		// The host object has no such member, so the name is a local of the procedure.
		const { printed, error } = await translateAndRun(
			[
				{
					name: 'M',
					kind: 'standard',
					source: `Private Sub Renew(ByRef v)
Set v = New Trace
v.Tag = "made"
End Sub
Sub Main()
Renew q
Debug.Print q.Tag
End Sub`,
				},
				{ name: 'Trace', kind: 'class', source: trace },
			],
			'M',
			'Main',
		);
		expect(error).toBeNull();
		expect(printed).toEqual(['new', 'made', 'release made']);
	});

	const owners = `Public Type Owner
    O As Trace
    Items As Variant
End Type
Function Make(ByVal tag As String) As Trace
    Set Make = New Trace
    Make.Tag = tag
End Function
`;

	it('terminates nothing that arrays and records hold when a program ends', async () => {
		const result = await translateAndRun(
			[
				{
					name: 'M',
					kind: 'standard',
					source: `Dim kept As Variant
${owners}Sub Main()
    Dim r As Owner
    Set r.O = Make("field")
    r.Items = Array(Make("item"), Array(Make("nested")))
    kept = Array(Make("kept"))
    End
End Sub
`,
				},
				{ name: 'Trace', kind: 'class', source: trace },
			],
			'M',
			'Main',
		);
		expect(result.printed).toEqual(['new', 'new', 'new', 'new']);
	});

	it('writes a counted record and a held operand only where they are needed', async () => {
		const { printed, reversed } = await run(`Dim list(1) As Trace, items As Variant
${owners}Function Clear() As Long
    items = Empty
End Function
Sub Take(ByVal t As Trace, ByVal n As Long)
    Debug.Print t.Tag
End Sub
Sub Show(ByVal t, ByVal n As Long)
    Debug.Print t.Tag
End Sub
Sub Main()
    Dim t As Trace, r As Owner
    Set t = Make("local")
    Take t, Clear()
    Set list(0) = Make("element")
    Take list(0), 1
    items = Array(list(0)): Set list(0) = Nothing
    Show items(0), Clear()
    Set r.O = t
End Sub
`);
		expect(printed).toEqual([
			'new',
			'local',
			'new',
			'element',
			'element',
			'release element',
			'release local',
		]);
		const code = translateModules([
			{ name: 'M', kind: 'standard', source: reversed[0]!.code },
			{ name: 'Trace', kind: 'class', source: trace },
		]).modules[0]!.code;
		expect(code).toContain('countedRecord(');
		expect(code).toMatch(/Take\(t, Clear\(\)\)/);
		expect(code).toMatch(/Take\(heldObject\(list\[0\]!\), 1\)/);
		expect(code).toMatch(
			/Show\(heldObject\(copyArray\(vbIndex\(items, .*\)\), true\), Clear\(\)\)/,
		);
		expect(await runVba(reversed, 'Main')).toEqual({ lines: printed, error: null });
	});

	it('leaves the array a function gives to JavaScript out of the count', async () => {
		const result = await translateAndRun(
			[
				{
					name: 'M',
					kind: 'standard',
					source: `${owners}Function Main() As Variant
    Main = Array(Make("given"), 1)
End Function
`,
				},
				{ name: 'Trace', kind: 'class', source: trace },
			],
			'M',
			'Main',
		);
		expect(result.printed).toEqual(['new']);
	});

	it('terminates what deeply nested arrays hold without running out of stack', async () => {
		const { printed } = await run(`${owners}Sub Main()
    Dim v As Variant, i As Long, held(0) As Variant
    v = Array(Make("deep"))
    For i = 1 To 200
        held(0) = v
        v = held
        held(0) = Empty
    Next
    Debug.Print "built"
    v = Empty
    Debug.Print "done"
End Sub
`);
		expect(printed).toEqual(['new', 'built', 'release deep', 'done']);
	});

	it('terminates a chain of owners longer than the stack', async () => {
		const { printed } = await run(
			`Public Ended As Long
Sub Main()
    Dim last As Owner, item As Owner, i As Long
    For i = 1 To 20000
        Set item = New Owner
        item.Held = Array(last)
        Set last = item
    Next
    Set item = Nothing
    Debug.Print "built"
    Set last = Nothing
    Debug.Print Ended
End Sub
`,
			trace,
			`Public Held As Variant
Private Sub Class_Terminate()
    Ended = Ended + 1
End Sub
`,
		);
		expect(printed).toEqual(['built', ' 20000 ']);
	});

	it('ends a recursion that holds objects with error 28', async () => {
		const { printed } = await run(`Sub Deeper(ByVal item As Trace)
    Deeper item
End Sub
Sub Main()
    On Error Resume Next
    Dim t As New Trace
    t.Tag = "once"
    Deeper t
    Debug.Print Err.Number
End Sub
`);
		expect(printed).toEqual(['new', ' 28 ', 'release once']);
	});

	it('names the ByRef parameters of a procedure that fails', async () => {
		const code = translateModules([
			{
				name: 'M',
				kind: 'standard',
				source: `Sub Give(item As Trace, ByVal other As Trace, count As Long, ParamArray rest())
    Debug.Print item.Tag; count
End Sub
`,
			},
			{ name: 'Trace', kind: 'class', source: trace },
		]).modules[0]!.code;
		expect(code).toContain('throw failObjects(e, item, ...rest);');
	});

	it('checks the object of a store once its arguments and value have run', async () => {
		const { printed } = await run(`${owners}Sub Main()
    On Error Resume Next
    Dim v As Variant, t As Trace
    v = Array(Empty, Nothing)
    v(1).Tag(Make("index").Tag) = Make("value").Tag
    Debug.Print Err.Number
    Err.Clear
    Set t = Make("kept")
    Set t = v
    Debug.Print Err.Number; t.Tag
End Sub
`);
		expect(printed).toEqual([
			...['new', 'new', 'release index', 'release value'],
			...[' 91 ', 'new', ' 424 kept', 'release kept'],
		]);
	});
});
