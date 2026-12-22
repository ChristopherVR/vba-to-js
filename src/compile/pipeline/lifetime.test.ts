import { describe, expect, it } from 'vitest';
import { EMPTY, hostClass } from 'vba-interpreter/runtime';
import { compileToSource } from './compile';
import { printed, runVba } from '../test-support/run-vba';

const cls = (name: string, source: string) => ({ name, kind: 'class' as const, source });
const mod = (source: string) => ({ name: 'Module1', kind: 'standard' as const, source });
const lines = (...l: string[]) => l.join('\n');

/** A class that reports its Terminate. */
const tracer = cls(
	'C',
	lines(
		'Public Tag As String',
		'Public Fail As Boolean',
		'Private Sub Class_Terminate()',
		'Debug.Print "bye " & Tag',
		'If Fail Then Err.Raise 6001',
		'End Sub',
	),
);
const make = lines(
	'Function Make(t As String) As C',
	'Set Make = New C',
	'Make.Tag = t',
	'End Function',
);

describe('Class_Terminate', () => {
	it('collects after a For header only when the header can drop an object', () => {
		const collects = (header: string): number => {
			const body = lines('Function N(o) As Long', 'N = 2', 'End Function', 'Sub Main()');
			const loop = lines('Dim i As Long, k As Long, o As Object', header, 'Next', 'End Sub');
			const { source } = compileToSource({ modules: [tracer, mod(lines(body, loop))] });
			return source.slice(source.indexOf('_main_sub(')).split('$.gc(').length - 1;
		};
		expect(collects('For i = 1 To N(New C)')).toBe(collects('For i = 1 To k * 2') + 1);
	});

	it('runs when the last reference goes, at the end of that statement', async () => {
		const src = lines(
			make,
			'Sub Main()',
			'Dim a As C, b As C',
			'Set a = Make("a")',
			'Set b = a',
			'Set a = Nothing',
			'Debug.Print "b still holds it"',
			'Set b = Make("next")',
			'Debug.Print "end"',
			'End Sub',
		);
		expect(await printed([tracer, mod(src)])).toEqual([
			'b still holds it',
			'bye a',
			'end',
			'bye next',
		]);
	});

	it('holds a result called without parentheses, and what a callee stores in a temporary', async () => {
		const src = lines(
			'Function Fresh() As C',
			'Set Fresh = New C',
			'Fresh.Tag = "fresh"',
			'End Function',
			'Sub Look(ByVal c As C)',
			'Debug.Print "look " & c.Tag',
			'Set c = Nothing',
			'Debug.Print "looked"',
			'End Sub',
			'Sub Fill(v As Variant)',
			'Set v = Fresh',
			'Debug.Print "filled " & v.Tag',
			'End Sub',
			'Sub Main()',
			'Look Fresh',
			'Fill 1 + 1',
			'Debug.Print "end"',
			'End Sub',
		);
		expect(await printed([tracer, mod(src)])).toEqual([
			'look fresh',
			'looked',
			'bye fresh',
			'filled fresh',
			'bye fresh',
			'end',
		]);
	});

	it('releases locals in reverse order of declaration when a procedure leaves', async () => {
		const src = lines(
			make,
			'Sub Inner()',
			'Dim x As C, y As C',
			'Set x = Make("x")',
			'Set y = Make("y")',
			'End Sub',
			'Sub Main()',
			'Inner',
			'Debug.Print "back"',
			'End Sub',
		);
		expect(await printed([tracer, mod(src)])).toEqual(['bye y', 'bye x', 'back']);
	});

	it("terminates a failing procedure's locals before the caller's handler runs", async () => {
		const src = lines(
			make,
			'Sub Fails()',
			'Dim t As C',
			'Set t = Make("t")',
			'Err.Raise 5',
			'End Sub',
			'Sub Main()',
			'On Error GoTo h',
			'Fails',
			'Exit Sub',
			'h:',
			'Debug.Print "handler"; Err.Number',
			'End Sub',
		);
		expect(await printed([tracer, mod(src)])).toEqual(['bye t', 'handler 5 ']);
	});

	it('drops an error raised in Class_Terminate and keeps Err as it was', async () => {
		const src = lines(
			make,
			'Sub Main()',
			'Dim t As C',
			'Set t = Make("t")',
			't.Fail = True',
			'Set t = Nothing',
			'Debug.Print "after"; Err.Number',
			'End Sub',
		);
		expect(await printed([tracer, mod(src)])).toEqual(['bye t', 'after 0 ']);
	});

	it('terminates an object removed from a Collection and a temporary', async () => {
		const src = lines(
			make,
			'Sub Main()',
			'Dim c As New Collection',
			'c.Add Make("kept")',
			'Debug.Print Make("temp").Tag',
			'c.Remove 1',
			'Debug.Print "end"',
			'End Sub',
		);
		expect(await printed([tracer, mod(src)])).toEqual(['temp', 'bye temp', 'bye kept', 'end']);
	});

	it('holds a temporary passed ByRef until the calling statement ends', async () => {
		const src = lines(
			'Dim keep As C',
			make,
			'Sub Drop(o As C)',
			'Set keep = o',
			'Set keep = Nothing',
			'Debug.Print "dropped"',
			'End Sub',
			'Sub Main()',
			'Drop Make("t")',
			'Debug.Print "after call"',
			'End Sub',
		);
		expect(await printed([tracer, mod(src)])).toEqual(['dropped', 'bye t', 'after call']);
	});

	it('keeps a With subject left by Exit For until the procedure leaves', async () => {
		const src = lines(
			make,
			'Sub Inner()',
			'Dim i As Long',
			'For i = 1 To 1',
			'With Make("w")',
			'Exit For',
			'End With',
			'Next',
			'Debug.Print "after loop"',
			'End Sub',
			'Sub Main()',
			'Inner',
			'With Make("block")',
			'End With',
			'Debug.Print "end"',
			'End Sub',
		);
		expect(await printed([tracer, mod(src)])).toEqual(['after loop', 'bye w', 'bye block', 'end']);
	});

	it('never terminates an object a host holds, and End runs no Terminate', async () => {
		const held: unknown[] = [];
		const host = hostClass({
			name: 'Keeper',
			members: {
				Keep: {
					call: (_self, args) => {
						held.push(args[0]);
						return EMPTY;
					},
				},
			},
		})({});
		const kept = lines(
			make,
			'Sub Main()',
			'Keeper.Keep Make("given")',
			'Debug.Print "end"',
			'End Sub',
		);
		expect(await printed([tracer, mod(kept)], { globals: { Keeper: host } })).toEqual(['end']);
		expect(held).toHaveLength(1);
		const ended = lines(make, 'Sub Main()', 'Dim t As C', 'Set t = Make("t")', 'End', 'End Sub');
		const r = await runVba([tracer, mod(ended)]);
		expect(r.result.status).toBe('end');
		expect(r.output).toEqual([]);
	});

	it('awaits a Class_Terminate that waits on its host', async () => {
		const host = hostClass({
			name: 'Slow',
			members: { Value: { get: () => Promise.resolve({ vt: 8, v: 'late' }) } },
		})({});
		const slow = cls(
			'S',
			lines('Private Sub Class_Terminate()', 'Debug.Print "bye "; Slow.Value', 'End Sub'),
		);
		const src = lines(
			'Sub Main()',
			'Dim s As S',
			'Set s = New S',
			'Set s = Nothing',
			'Debug.Print "end"',
			'End Sub',
		);
		expect(await printed([slow, mod(src)], { globals: { Slow: host } })).toEqual([
			'bye late',
			'end',
		]);
	});
});

describe('the cost of lifetimes', () => {
	it('generates no lifetime code when no class has a Class_Terminate', () => {
		const plain = cls('P', 'Public Tag As String');
		const src = lines('Sub Main()', 'Dim p As P', 'Set p = New P', 'Set p = Nothing', 'End Sub');
		const out = compileToSource({ modules: [plain, mod(src)] });
		expect(out.source).not.toMatch(/\$\.(sw|rl|gc|hd|hw|hb|hv|hr|pinF)\(/);
	});

	it('leaves a procedure that never touches objects as it was', () => {
		const src = lines(
			make,
			'Function Sum(n As Long) As Long',
			'Dim i As Long',
			'For i = 1 To n: Sum = Sum + i: Next',
			'End Function',
		);
		const out = compileToSource({ modules: [tracer, mod(src)] });
		const sum = out.source.slice(out.source.indexOf('function p_module1_sum'));
		const body = sum.slice(0, sum.indexOf('\n}'));
		expect(body).not.toMatch(/\$q|\$\.sw|try/);
	});
});

describe('array elements passed ByRef', () => {
	it('lock their array for the call, then release it', async () => {
		const src = lines(
			'Dim a() As Long',
			'Sub Grow(x As Long)',
			'On Error Resume Next',
			'ReDim Preserve a(10)',
			'Debug.Print "in call"; Err.Number',
			'x = 1',
			'End Sub',
			'Sub Main()',
			'ReDim a(3)',
			'Grow a(1)',
			'ReDim Preserve a(10)',
			'Debug.Print "after"; UBound(a); a(1)',
			'End Sub',
		);
		expect(await printed(src)).toEqual(['in call 10 ', 'after 10  1 ']);
	});
});

describe('temporaries of a test', () => {
	it('unlock their array before the body runs', async () => {
		const src = lines(
			'Function F(x As Long) As Boolean',
			'x = x + 1',
			'F = x < 3',
			'End Function',
			'Sub Main()',
			'Dim a() As Long',
			'ReDim a(1 To 2)',
			'Do While F(a(1))',
			'ReDim Preserve a(1 To 3)',
			'Debug.Print a(1)',
			'Loop',
			'If F(a(2)) Then ReDim Preserve a(1 To 4)',
			'Select Case F(a(3))',
			'Case True: ReDim a(1 To 5)',
			'End Select',
			'Debug.Print UBound(a)',
			'End Sub',
		);
		expect(await printed(src)).toEqual([' 1 ', ' 2 ', ' 5 ']);
	});
});
