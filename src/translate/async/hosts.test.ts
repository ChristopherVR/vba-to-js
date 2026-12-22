// Asynchronous translations over hosts that answer with Promises: members, default members,
// enumerables, dialogs and a file system, each awaited where VBA evaluates it.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { VbaRuntimeError } from 'vba-interpreter/runtime';
import { browserPlatform } from '../../helpers/index';
import type { VbaModuleInput } from '../../front/project';
import { runVba } from '../../compile/test-support/run-vba';
import { nodePlatform } from '../../node/index';
import { slowFiles } from '../test-support/corpus';
import { translateAndRun } from '../test-support/run';

const later = <T>(value: T): Promise<T> => new Promise((done) => setTimeout(() => done(value), 1));
const rejects = (number: number): Promise<never> =>
	later(null).then(() => {
		throw new VbaRuntimeError(number);
	});

const module = (source: string, name = 'M', kind: 'standard' | 'class' = 'standard') =>
	({ name, kind, source }) as const;

const run = (
	source: string | readonly VbaModuleInput[],
	host: Record<string, unknown> = {},
	options = {},
	globals: readonly string[] = Object.keys(host),
) =>
	translateAndRun(
		typeof source === 'string' ? [module(source)] : source,
		'M',
		'Main',
		host,
		options,
		{ async: true, hostGlobals: globals },
	);

/** A sheet as a remote host has it: every member answers later. */
function sheet() {
	const cells = new Map<string, unknown>([['A1', 2]]);
	const log: string[] = [];
	const cell = (at: string) => ({
		get Value() {
			log.push(`get ${at}`);
			return later(cells.get(at));
		},
		let_Value(v: unknown) {
			log.push(`let ${at}`);
			return later(null).then(() => void cells.set(at, v));
		},
		Offset: (n: number) => later(cell(`A${Number(at.slice(1)) + n}`)),
	});
	return { cells, log, Range: (at: string) => later(cell(at)) };
}

it('awaits members of the host in VBA order', async () => {
	const host = { Sheet: sheet() };
	const { result, printed, error } = await run(
		`Function Pure(ByVal n As Long) As Long
    Pure = n * 2
End Function
Sub Main()
    Sheet.Range("A2").Value = Sheet.Range("A1").Value + 1
    Sheet.Range("A1").Offset(2).Value = Pure(Sheet.Range("A2").Value) & "!"
    Debug.Print Sheet.Range("A1").Value; Sheet.Range("A2").Value; Sheet.Range("A3").Value
End Sub`,
		host,
	);
	expect(error).toBeNull();
	expect(printed).toEqual([' 2  3 6!']);
	expect(host.Sheet.log).toEqual([
		...['get A1', 'let A2', 'get A2', 'let A3'],
		...['get A1', 'get A2', 'get A3'],
	]);
	const code = result.modules[0]?.code ?? '';
	expect(code).toContain('export function Pure(n: Long): Long {');
	expect(code).toContain('export async function Main(): Promise<void> {');
});

it('reads default members that answer later', async () => {
	const box = {
		get Value() {
			return later(21);
		},
	};
	const host = { Box: () => later(box), Pair: (i: number) => later(i * 10) };
	const { printed, error } = await run(
		`Sub Main()
    Dim o As Object, v
    Set o = Box()
    v = o
    Debug.Print v; o * 2; o & "x"; Pair(4)
    If o = 21 Then Debug.Print "equal"
End Sub`,
		host,
	);
	expect(error).toBeNull();
	expect(printed).toEqual([' 21  42 21x 40 ', 'equal']);
});

it('traps what a Promise rejects with', async () => {
	const host = { Service: { Fetch: () => rejects(1004), Name: later('svc') } };
	const { printed, error } = await run(
		`Function Try() As String
    On Error GoTo Failed
    Try = Service.Fetch()
    Exit Function
Failed:
    Try = "trapped " & Err.Number
    Resume Done
Done:
    Try = Try & "."
End Function
Sub Main()
    Debug.Print Try()
    On Error Resume Next
    Service.Fetch
    Debug.Print Err.Number; Service.Name
    Err.Clear
    If Service.Fetch() = 1 Then Debug.Print "then"
    Debug.Print Err.Number
    On Error GoTo 0
    Service.Fetch
End Sub`,
		host,
	);
	expect(printed).toEqual(['trapped 1004.', ' 1004 svc', 'then', ' 1004 ']);
	expect(error).toMatchObject({ number: 1004 });
});

it('loops over what enumerates later, in plain and resumable procedures', async () => {
	const host = {
		Names: () => ({
			async *[Symbol.asyncIterator]() {
				yield await later('a');
				yield await later('b');
				yield await later('c');
			},
		}),
	};
	const { printed, error } = await run(
		`Sub Main()
    Dim n
    For Each n In Names()
        If n = "c" Then Exit For
        Debug.Print n
    Next
    Jump
End Sub
Sub Jump()
    Dim n, i As Long
    On Error GoTo Failed
    For Each n In Names()
        i = i + 1
        If i = 2 Then Err.Raise 5
Again:
        Debug.Print i; n
    Next
    Exit Sub
Failed:
    Resume Again
End Sub`,
		host,
	);
	expect(error).toBeNull();
	expect(printed).toEqual(['a', 'b', ' 1 a', ' 2 b', ' 3 c']);
});

it('runs file statements and scripting objects over an asynchronous file system', async () => {
	const { printed, error, result } = await run(
		`Private Type Item
    Id As Integer
    Code As String * 3
End Type
Sub Main()
    Dim s As String, n As Integer, a As Item, b As Item, fso As Object
    MkDir "data"
    Open "data\\a.txt" For Output As #1
    Print #1, "one"; Tab(6); "two"
    Write #1, "x,y", 7
    Close #1
    Open "data\\a.txt" For Input As #1
    Line Input #1, s
    Debug.Print s
    Input #1, s, n
    Debug.Print s; n; EOF(1)
    Close
    Debug.Print Dir("data\\*.txt"); FileLen("data\\a.txt")
    a.Id = 3: a.Code = "abc"
    Open "r.bin" For Random As #2 Len = Len(a)
    Put #2, 2, a
    Get #2, 2, b
    Debug.Print b.Id; b.Code
    Close #2
    Name "r.bin" As "s.bin"
    Kill "s.bin"
    Debug.Print "[" & Dir("s.bin") & "]"
    Set fso = CreateObject("Scripting.FileSystemObject")
    Debug.Print fso.FileExists("data\\a.txt"); fso.GetFile("data\\a.txt").Name
    With fso.CreateTextFile("t.txt")
        .WriteLine "line"
        .Close
    End With
    Debug.Print fso.OpenTextFile("t.txt").ReadLine
    On Error Resume Next
    Open "none.txt" For Input As #1
    Debug.Print Err.Number
End Sub`,
		{},
		{ platform: browserPlatform({ files: slowFiles() }) },
	);
	expect(error).toBeNull();
	expect(printed).toEqual([
		...['one  two', 'x,y 7 True', 'a.txt 19 ', ' 3 abc', '[]', 'Truea.txt', 'line', ' 53 '],
	]);
	expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
});

it('awaits dialogs', async () => {
	const shown: string[] = [];
	const { printed, error } = await run(
		`Sub Main()
    If MsgBox("Go on?", vbYesNo) = vbYes Then Debug.Print InputBox("Name", , "x")
    DoEvents
End Sub`,
		{},
		{
			ui: {
				msgBox: (prompt: string) => (shown.push(prompt), later(6)),
				inputBox: () => later('Ann'),
			},
		},
	);
	expect(error).toBeNull();
	expect(shown).toEqual(['Go on?']);
	expect(printed).toEqual(['Ann']);
});

it('keeps the order of evaluation across an await', async () => {
	let n = 0;
	const host = { Tick: { Next: () => later(++n) } };
	const { printed, error } = await run(
		`Private total As Long
Function Bump() As Long
    total = total + Tick.Next()
    Bump = total
End Function
Sub Main()
    Dim a(5) As Long
    a(Bump()) = Bump()
    Debug.Print a(1); a(3); total + Bump(); Bump() - total * 2
End Sub`,
		host,
	);
	expect(error).toBeNull();
	expect(printed).toHaveLength(1);
	expect(printed).toEqual([(await sameOrder()).join('')]);
});

/** The same program with a synchronous counter, as the compiler runs it. */
async function sameOrder(): Promise<readonly string[]> {
	const { output } = await runVba([
		module(`Private total As Long
Private ticks As Long
Function Tick() As Long
    ticks = ticks + 1
    Tick = ticks
End Function
Function Bump() As Long
    total = total + Tick()
    Bump = total
End Function
Sub Main()
    Dim a(5) As Long
    a(Bump()) = Bump()
    Debug.Print a(1); a(3); total + Bump(); Bump() - total * 2
End Sub`),
	]);
	return output;
}

it('waits in Class_Initialize, properties, events and Class_Terminate', async () => {
	const host = {
		Remote: { Get: (key: string) => later(`<${key}>`), Log: (_: string) => later(null) },
	};
	const score = module(
		`Public Event Changed(ByVal by As String, ByRef keep As Boolean)
Private held As String
Private Sub Class_Initialize()
    held = Remote.Get("init")
End Sub
Private Sub Class_Terminate()
    Remote.Log held
    Debug.Print "end " & held
End Sub
Public Property Get Text() As String
    Text = held & Remote.Get("get")
End Property
Public Property Let Text(ByVal s As String)
    Dim keep As Boolean
    RaiseEvent Changed(Remote.Get(s), keep)
    If keep Then held = s
End Property`,
		'Score',
		'class',
	);
	const watcher = module(
		`Private WithEvents target As Score
Public Sub Watch(ByVal s As Score)
    Set target = s
End Sub
Private Sub target_Changed(ByVal by As String, ByRef keep As Boolean)
    Debug.Print "changing " & Remote.Get(by)
    keep = True
End Sub`,
		'Watcher',
		'class',
	);
	const main = module(`Sub Main()
    Dim s As New Score, w As New Watcher, o As Object, list(1) As New Score, other As New Score
    w.Watch s
    s.Text = "new"
    Debug.Print s.Text
    Set o = s
    o.Text = "late"
    Debug.Print o.Text
    Debug.Print list(1).Text
    Use other
    Set o = Nothing
End Sub
Sub Use(ByRef item As Score)
    Debug.Print "use " & item.Text
End Sub`);
	const { printed, error } = await run([main, score, watcher], host);
	expect(error).toBeNull();
	// The compiled program with the same functions in a module of its own.
	const remote = module(
		`Function Get_(ByVal key As String) As String
    Get_ = "<" & key & ">"
End Function
Sub Log(ByVal text As String)
End Sub`.replaceAll('Get_', 'Fetch'),
		'Remote',
	);
	const compiled = await runVba(
		[main, score, watcher, remote].map((m) => ({
			...m,
			source: m.source.replaceAll('Remote.Get(', 'Remote.Fetch('),
		})),
	);
	expect(compiled.result.error).toBeUndefined();
	expect(printed).toEqual(compiled.output);
	expect(printed.slice(0, 2)).toEqual(['changing <<new>>', 'new<get>']);
});

it('stops an endless recursion that awaits', async () => {
	const host = { Remote: { Get: () => later(1) } };
	const { printed, error } = await run(
		`Private depth As Long
Function Down() As Long
    depth = depth + 1
    If depth < 0 Then Debug.Print Remote.Get()
    Down = Down() + 1
End Function
Sub Main()
    On Error Resume Next
    Down
    Debug.Print Err.Number
    depth = -3
    Err.Clear
    On Error GoTo 0
End Sub`,
		host,
	);
	expect(error).toBeNull();
	expect(printed).toEqual([' 28 ']);
});

it('works on real files through the Node platform', async () => {
	const root = mkdtempSync(join(tmpdir(), 'vba-to-js-async-'));
	try {
		const { printed, error } = await run(
			`Sub Main()
    Open "a.txt" For Output As #1
    Print #1, "hi"
    Close #1
    Debug.Print Dir("*.txt"); FileLen("a.txt")
End Sub`,
			{},
			{ platform: nodePlatform({ root, write: true }) },
		);
		expect(error).toBeNull();
		expect(printed).toEqual(['a.txt 4 ']);
		expect(readFileSync(join(root, 'a.txt'), 'latin1')).toBe('hi\r\n');
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
