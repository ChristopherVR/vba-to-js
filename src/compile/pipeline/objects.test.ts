import { describe, expect, it } from 'vitest';
import { hostClass, vStr, type Value } from 'vba-interpreter/runtime';
import { compileToSource } from './compile';
import { printed, runVba } from '../test-support/run-vba';

const cls = (name: string, source: string) => ({ name, kind: 'class' as const, source });
const mod = (source: string) => ({ name: 'Module1', kind: 'standard' as const, source });

describe('procedures', () => {
	it('passes ByRef and ByVal arguments like VBA', async () => {
		const src = `Sub Bump(ByRef a As Long, ByVal b As Long)
  a = a + 1: b = b + 1
End Sub
Sub Main()
  Dim x As Long, y As Long, arr(1) As Long
  Bump x, y
  Bump arr(1), (y)
  Debug.Print x; y; arr(1)
End Sub`;
		expect(await printed(src)).toEqual([' 1  0  1 ']);
	});

	it('fills Optional parameters and collects a ParamArray', async () => {
		const src = `Function Opt(a As Long, Optional b As Long = 10, Optional c) As String
  Opt = a + b & IsMissing(c)
End Function
Function Total(ParamArray xs()) As Long
  Dim v
  For Each v In xs: Total = Total + v: Next
End Function
Sub Main()
  Debug.Print Opt(1); Opt(1, 2, 3); Total(1, 2, 3)
End Sub`;
		expect(await printed(src)).toEqual(['11True3False 6 ']);
	});

	it('recurses natively and keeps typed locals raw', async () => {
		const src = `Function Fib(n As Long) As Long
  If n < 2 Then Fib = n Else Fib = Fib(n - 1) + Fib(n - 2)
End Function
Sub Main()
  Debug.Print Fib(20)
End Sub`;
		expect(await printed(src)).toEqual([' 6765 ']);
		const js = compileToSource({ modules: [mod(src)] }).source;
		expect(js).toMatch(/function p_module1_fib_function\(a_n\)/);
		expect(js).not.toMatch(/async function p_module1_fib/);
	});

	it('runs a procedure with arguments through run()', async () => {
		const r = await runVba(
			'Function Twice(ByVal s As String) As String\nTwice = s & s\nEnd Function',
			'Twice',
			{
				args: [vStr('ab')],
			},
		);
		expect(r.result.value).toEqual(vStr('abab'));
	});
});

describe('classes and events', () => {
	it('connects a public WithEvents variable set from another module', async () => {
		const source = cls(
			'Source',
			'Public Event Hit(ByVal n As Long)\nPublic Sub Go(ByVal n As Long)\nRaiseEvent Hit(n)\nEnd Sub',
		);
		const watcher = cls(
			'Watcher',
			'Public WithEvents Src As Source\nPrivate Sub Src_Hit(ByVal n As Long)\nDebug.Print n\nEnd Sub',
		);
		const main = mod(`Sub Main()
  Dim s As New Source, w As New Watcher, o As Object
  Set w.Src = s: s.Go 1
  Set w.Src = Nothing: s.Go 2
  Set o = w
  Set o.Src = s: s.Go 3
End Sub`);
		expect(await printed([main, source, watcher])).toEqual([' 1 ', ' 3 ']);
	});

	it('creates objects with fields, properties, methods and Class_Initialize', async () => {
		const counter = cls(
			'CCounter',
			`Public Step As Long
Private m As Long
Private Sub Class_Initialize(): Step = 1: End Sub
Public Sub Tick(): m = m + Step: End Sub
Public Property Get Value() As Long: Value = m: End Property
Public Property Let Value(ByVal v As Long): m = v: End Property`,
		);
		const main = mod(`Sub Main()
  Dim c As New CCounter
  c.Tick
  c.Step = 5
  c.Tick
  Debug.Print c.Value
  c.Value = 100
  Debug.Print c.Value; TypeName(c); TypeOf c Is CCounter
End Sub`);
		expect(await printed([main, counter])).toEqual([' 6 ', ' 100 CCounterTrue']);
	});

	it('connects WithEvents handlers and passes ByRef event arguments', async () => {
		const source = cls(
			'CSource',
			`Public Event Changed(ByVal v As Long, Cancel As Boolean)
Public Function SetValue(ByVal v As Long) As Boolean
  Dim c As Boolean
  RaiseEvent Changed(v, c)
  SetValue = Not c
End Function`,
		);
		const sink = cls(
			'CSink',
			`Private WithEvents src As CSource
Public Sub Attach(s As CSource): Set src = s: End Sub
Private Sub src_Changed(ByVal v As Long, Cancel As Boolean)
  Cancel = v > 10
End Sub`,
		);
		const main = mod(`Sub Main()
  Dim s As New CSource, k As New CSink
  k.Attach s
  Debug.Print s.SetValue(5); s.SetValue(50)
End Sub`);
		expect(await printed([main, source, sink])).toEqual(['TrueFalse']);
	});

	it('awaits asynchronous host calls (MsgBox) in async procedures only', async () => {
		const src = `Function Ask() As Long
  Ask = MsgBox("go?", vbYesNo)
End Function
Function Pure(ByVal n As Long) As Long
  Pure = n * 2
End Function
Sub Main()
  Debug.Print Ask(); Pure(4)
End Sub`;
		const ui = { msgBox: async () => 6, inputBox: async () => null };
		expect(await printed(src, { session: { ui } })).toEqual([' 6  8 ']);
		const js = compileToSource({ modules: [mod(src)] }).source;
		expect(js).toMatch(/async function p_module1_ask_function/);
		expect(js).toMatch(/\nfunction p_module1_pure_function/);
	});

	it('resolves undeclared names on the host global object', async () => {
		const cells = new Map<string, Value>();
		const app = hostClass<Map<string, Value>>({
			name: 'Application',
			members: {
				Range: {
					get: (m, a) => m.get(String((a[0] as { v?: unknown } | undefined)?.v)) ?? { vt: 0 },
					let: (m, a, v) => {
						m.set(String((a[0] as { v?: unknown } | undefined)?.v), v);
					},
				},
			},
		})(cells);
		const src = 'Sub Main()\nRange("A1") = 41\nDebug.Print Range("A1") + 1\nEnd Sub';
		expect(await printed(src, { globalObject: app })).toEqual([' 42 ']);
	});

	it('lets a read-only host property through the default member of its result', async () => {
		const cell = { value: { vt: 0 } as Value };
		const range = hostClass<typeof cell>({
			name: 'Range',
			defaultMember: 'Value',
			members: {
				Value: {
					get: (c) => c.value,
					let: (c, _a, v) => {
						c.value = v;
					},
				},
			},
		})(cell);
		const app = hostClass<null>({
			name: 'Application',
			members: { ActiveCell: { get: () => ({ vt: 9, v: range }) } },
		})(null);
		const src = 'Sub Main()\nActiveCell = 5\nDebug.Print ActiveCell + 1\nEnd Sub';
		expect(await printed(src, { globalObject: app })).toEqual([' 6 ']);
	});

	it('creates a public As New field the first time it is read through the object', async () => {
		const acc = cls('Acc', 'Public Items As New Collection');
		const src = `Sub Main()
Dim a As New Acc
a.Items.Add 5
Dim o As Object
Set o = a
o.Items.Add 6
Debug.Print a.Items.Count; o.Items(2)
End Sub`;
		expect(await printed([mod(src), acc])).toEqual([' 2  6 ']);
	});

	it('binds a document module to its host object whatever the key case', async () => {
		const sheet = hostClass({ name: 'Worksheet', members: { Name: { get: () => vStr('Data') } } })(
			{},
		);
		const doc = {
			name: 'Sheet1',
			kind: 'document' as const,
			source: `Sub Show()
Debug.Print Me.Name
End Sub`,
		};
		const r = await runVba([doc], 'Sheet1.Show', { documentObjects: { SHEET1: sheet } });
		expect(r.output).toEqual(['Data']);
	});

	it('never takes a document host object from Object.prototype', async () => {
		const doc = {
			name: 'constructor',
			kind: 'document' as const,
			source: `Sub Show()
Debug.Print Me.Name
End Sub`,
		};
		const r = await runVba([doc], 'constructor.Show', { documentObjects: {} });
		expect(r.result.ok).toBe(false);
		expect(r.result.error?.number).toBe(438);
	});
});
