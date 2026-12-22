import { expect, it } from 'vitest';
import { createInterpreter } from 'vba-interpreter';
import { printed } from '../compile/test-support/run-vba';
import { browserPlatform, MemoryFileSystem, VbaFiles } from '../helpers/index';
import { reverseModules } from '../reverse/index';
import { translateAndRun } from './test-support/run';

const moduleOf = (source: string) => ({ name: 'Records', kind: 'standard' as const, source });
const bytes = (files: MemoryFileSystem) => [...files.read(files.parse('table.bin'))];

/** Compare storage bytes in addition to the values read back by each engine. */
async function interpret(source: string, expected: string[]) {
	const files = new MemoryFileSystem();
	const lines: string[] = [];
	const program = createInterpreter({
		modules: [moduleOf(source)],
		session: { platform: browserPlatform({ files }), debug: { print: (line) => lines.push(line) } },
	});
	try {
		expect(program.diagnostics).toEqual([]);
		const result = await program.run('Main');
		expect(result.ok, JSON.stringify(result)).toBe(true);
		expect(lines).toEqual(expected);
		return bytes(files);
	} finally {
		program.dispose();
	}
}

async function compare(source: string, expected: string[]) {
	const reference = await interpret(source, expected);
	const modules = [moduleOf(source)];
	const compiled = new MemoryFileSystem();
	expect(
		await printed(modules, { session: { platform: browserPlatform({ files: compiled }) } }),
	).toEqual(expected);
	expect(bytes(compiled)).toEqual(reference);
	const files = new MemoryFileSystem();
	const run = await translateAndRun(
		modules,
		'Records',
		'Main',
		{},
		{ platform: browserPlatform({ files }) },
	);
	expect(run.result.diagnostics).toEqual([]);
	expect(run.error).toBeNull();
	expect(run.printed).toEqual(expected);
	expect(bytes(files)).toEqual(reference);
	const back = reverseModules(
		run.result.modules.map(({ fileName, code }) => ({ fileName, source: code })),
	);
	expect(back.diagnostics).toEqual([]);
	const code = back.modules[0]!.code;
	expect(await interpret(code, expected)).toEqual(reference);
	return { code, reference };
}

it('uses existing bounds for Binary arrays in column-major order without descriptors', async () => {
	const { reference } = await compare(
		`Option Explicit
Sub Main()
    Dim a(1 To 2, 3 To 4) As Byte, b(1 To 2, 3 To 4) As Byte
    Dim x() As Integer, y() As Integer
    a(1, 3) = 1
    a(2, 3) = 2
    a(1, 4) = 3
    a(2, 4) = 4
    ReDim x(-1 To 0)
    ReDim y(-1 To 0)
    x(-1) = 513
    x(0) = 10
    Open "table.bin" For Binary As #1
    Put #1, 1, a
    Put #1, , x
    Get #1, 1, b
    Get #1, , y
    Debug.Print b(2, 3) & ":" & b(1, 4)
    Debug.Print LBound(y) & ":" & UBound(y) & ":" & y(-1) & ":" & y(0)
    Close #1
End Sub`,
		['2:3', '-1:0:513:10'],
	);
	expect(reference).toEqual([1, 2, 3, 4, 1, 2, 10, 0]);
});

it('keeps fixed string elements at their declared byte width in Binary files', async () => {
	const { reference } = await compare(
		`Option Explicit
Sub Main()
    Dim codes(1 To 2) As String * 3, readBack(1 To 2) As String * 3
    codes(1) = "ab"
    codes(2) = "xyz!"
    Open "table.bin" For Binary As #1
    Put #1, 1, codes
    Get #1, 1, readBack
    Debug.Print readBack(1) & ":" & readBack(2)
    Close #1
End Sub`,
		['ab :xyz'],
	);
	expect(reference).toEqual([97, 98, 32, 120, 121, 122]);
});

it('uses nested layouts and fixed array fields for Random records, Len and LenB', async () => {
	const { reference } = await compare(
		`Option Explicit
Private Type Header
    Id As Integer
    Code As String * 3
End Type
Private Type Row
    Info As Header
    Samples(1 To 2) As Integer
End Type
Sub Main()
    Dim r As Row, t As Row
    r.Info.Id = 513
    r.Info.Code = "AB"
    r.Samples(1) = 17
    r.Samples(2) = 19
    Open "table.bin" For Random As #1 Len = Len(r)
    Put #1, 1, r
    Get #1, 1, t
    Debug.Print Len(t) & ":" & LenB(t) & ":" & t.Info.Id & ":" & t.Info.Code
    Debug.Print t.Samples(1) & ":" & t.Samples(2)
    Close #1
End Sub`,
		['9:12:513:AB ', '17:19'],
	);
	expect(reference).toEqual([1, 2, 65, 66, 32, 17, 0, 19, 0]);
});

it('restores fixed and dynamic arrays of records without replacing their element type', async () => {
	await compare(
		`Option Explicit
Private Type Sample
    Total As LongLong
    Tag As String * 2
End Type
Sub Main()
    Dim r(1 To 2) As Sample, t(1 To 2) As Sample
    Dim a() As Sample, b() As Sample
    r(1).Total = 9007199254740993^
    r(2).Tag = "OK"
    ReDim a(5 To 6)
    a(6).Total = 42
    Open "table.bin" For Random As #1 Len = 30
    Put #1, 1, r
    Put #1, 2, a
    Get #1, 1, t
    Get #1, 2, b
    Debug.Print CStr(t(1).Total) & ":" & t(2).Tag
    Debug.Print LBound(b) & ":" & UBound(b) & ":" & b(6).Total
    ReDim Preserve b(5 To 7)
    Debug.Print b(6).Total & ":" & b(7).Total
    Close #1
End Sub`,
		['9007199254740993:OK', '5:6:42', '42:0'],
	);
});

it('preserves record ranges and evaluates them before it checks the channel', async () => {
	const { code } = await compare(
		`Option Explicit
Private Function Mark() As Long
    Debug.Print "called"
    Mark = 3
End Function
Sub Main()
    Open "table.bin" For Binary As #1
    Lock #1, 2 To Mark()
    Unlock #1, 2 To Mark()
    Lock #1, 5
    Unlock #1, 5
    Lock #1, To 2
    Unlock #1, To 2
    Close #1
    On Error Resume Next
    Lock #1, 4 To Mark()
    Debug.Print CStr(Err.Number)
End Sub`,
		['called', 'called', 'called', '52'],
	);
	expect(code).toContain('Lock #1, 2 To Mark');
	expect(code).toContain('Unlock #1, 5');
	expect(code).toContain('Unlock #1, To 2');
});

it('limits nested layouts and never invokes field getters', () => {
	let called = false;
	const value = {
		info: {
			get id() {
				called = true;
				return 1;
			},
		},
	};
	expect(() => VbaFiles.Len(value, [['info', [['id', 'Long']]]])).toThrow();
	expect(called).toBe(false);
	expect(() =>
		VbaFiles.Len({ info: { id: 'a' } }, [['info', [['id', 'String', 90000]]]]),
	).toThrow();
});
