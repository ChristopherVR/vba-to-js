// ByRef arguments must see every write to the caller's variable while the callee runs. These pin
// the cases the semantic layer's write facts miss today (writes through late calls, RaiseEvent
// arguments, Static locals, default-member Lets), so a by-value optimisation that trusts those
// facts fails here.
import { describe, expect, it } from 'vitest';
import { hostClass, vLng } from 'vba-interpreter/runtime';
import { printed } from '../test-support/run-vba';

const cls = (name: string, source: string) => ({ name, kind: 'class' as const, source });
const mod = (source: string) => ({ name: 'Module1', kind: 'standard' as const, source });

describe('ByRef aliasing', () => {
	it('passes evaluated named values to a host, even when a later argument changes the variable', async () => {
		const host = hostClass({
			name: 'Sink',
			members: {
				Observe: {
					params: ['before', 'after'],
					get: (_, args) => {
						expect(args).toEqual([vLng(3), vLng(4)]);
						return vLng(7);
					},
				},
			},
		})({});
		const source = `Function NextValue(ByRef n As Long) As Long
    n = n + 1
    NextValue = n
End Function
Sub Main()
    Dim n As Long, obj As Object
    Set obj = Sink
    n = 3
    Debug.Print CStr(obj.Observe(before:=n, after:=NextValue(n)))
    Debug.Print CStr(n)
End Sub`;
		expect(await printed(source, { globals: { Sink: host } })).toEqual(['7', '4']);
	});

	it('uses the interface declaration for argument order, names and writable references', async () => {
		const contract = cls(
			'ICounter',
			`Public Sub Bump(ByRef num As Long, ByVal delta As Long, ByVal factor As Long)
End Sub`,
		);
		const counter = cls(
			'Counter',
			`Implements ICounter
Private Sub ICounter_Bump(ByRef x As Long, ByVal d As Long, ByVal f As Long)
    x = x * f + d
End Sub`,
		);
		const main = mod(`Function Mark(ByVal v As Long) As Long
    Debug.Print CStr(v)
    Mark = v
End Function
Sub Main()
    Dim api As ICounter, n As Long
    Set api = New Counter
    n = 3
    With api
        .Bump factor:=Mark(9), delta:=Mark(6), num:=n
    End With
    Debug.Print CStr(n)
End Sub`);
		expect(await printed([main, counter, contract])).toEqual(['6', '9', '33']);
	});

	it('distinguishes missing, misplaced and unknown method arguments', async () => {
		const counter = cls(
			'Counter',
			`Public Sub Bump(ByRef n As Long, Optional ByVal amount As Long = 1)
    n = n + amount
End Sub`,
		);
		const main = mod(`Sub Main()
    Dim o As Object, n As Long
    Set o = New Counter
    On Error Resume Next
    o.Bump amount:=2
    Debug.Print CStr(Err.Number)
    Err.Clear
    o.Bump , amount:=2
    Debug.Print CStr(Err.Number)
    Err.Clear
    o.Bump n, n:=n
    Debug.Print CStr(Err.Number)
    Err.Clear
    o.Bump unknown:=n
    Debug.Print CStr(Err.Number)
    Debug.Print CStr(n)
End Sub`);
		expect(await printed([main, counter])).toEqual(['450', '449', '448', '448', '0']);
	});

	it('distinguishes whole-array subscripts from copying parentheses in late-bound calls', async () => {
		const state = {
			name: 'State',
			kind: 'standard' as const,
			source: 'Option Explicit\nPublic items(2) As Long',
		};
		const worker = cls(
			'Worker',
			`Option Explicit
Public Sub AddFive(ByRef data() As Long)
    data(1) = data(1) + 5
End Sub`,
		);
		const main = mod(`Option Explicit
Sub Forward(ByRef data() As Long, ByVal obj As Object)
    obj.AddFive data()
End Sub
Sub Main()
    Dim own(2) As Long, obj As Object
    Set obj = New Worker
    obj.AddFive State.items
    Debug.Print CStr(State.items(1))
    obj.AddFive State.items()
    Debug.Print CStr(State.items(1))
    obj.AddFive items()
    Debug.Print CStr(State.items(1))
    obj.AddFive own()
    Debug.Print CStr(own(1))
    obj.AddFive (own)
    Debug.Print CStr(own(1))
    Forward own, obj
    Debug.Print CStr(own(1))
End Sub`);
		expect(await printed([state, worker, main])).toEqual(['5', '10', '15', '5', '5', '10']);
	});

	it('sees a write made by a late-bound member the variable was passed to', async () => {
		const bumper = cls('CBump', 'Public Sub Bump(v As Long)\n  v = v + 10\nEnd Sub');
		const main = mod(`Sub Show(x As Long, o As Object)
  o.Bump x
  Debug.Print x
End Sub
Sub Main()
  Dim n As Long, o As Object
  n = 1
  Set o = New CBump
  Show n, o
  Debug.Print n
End Sub`);
		expect(await printed([main, bumper])).toEqual([' 11 ', ' 11 ']);
	});

	it('sees a write a handler makes through a RaiseEvent argument', async () => {
		const source = cls(
			'CSource',
			`Public Event Ask(Cancel As Boolean)
Public Sub Fire(c As Boolean)
  RaiseEvent Ask(c)
  Debug.Print c
End Sub`,
		);
		const sink = cls(
			'CSink',
			`Private WithEvents s As CSource
Public Sub Attach(x As CSource): Set s = x: End Sub
Private Sub s_Ask(Cancel As Boolean): Cancel = True: End Sub`,
		);
		const main = mod(`Sub Main()
  Dim s As New CSource, k As New CSink, c As Boolean
  k.Attach s
  s.Fire c
  Debug.Print c
End Sub`);
		expect(await printed([main, source, sink])).toEqual(['True', 'True']);
	});

	it('creates an element of an As New array passed ByRef', async () => {
		const item = cls('Item', 'Public N As Long');
		const main = mod(`Public Pool(2) As New Item
Function At(ByVal i As Long) As Long
  Debug.Print "at"
  At = i
End Function
Sub Typed(ByRef x As Item): x.N = x.N + 1: End Sub
Sub Untyped(ByRef x): x.N = x.N + 10: End Sub
Sub Clear(ByRef x As Item): Set x = Nothing: End Sub
Sub Main()
  Dim a(1) As New Item, d() As New Item
  Typed a(At(1)): Untyped a(1): Typed a(1)
  ReDim d(1)
  Untyped d(0): Typed Pool(2)
  Debug.Print a(1).N; d(0).N; Pool(2).N
  Clear a(1)
  Debug.Print a(1).N
End Sub`);
		expect(await printed([main, item])).toEqual(['at', ' 12  10  1 ', ' 0 ']);
	});

	it('sees a Static local written by a recursive activation', async () => {
		const main = mod(`Sub P(x As Long, n As Long)
  Static s As Long
  If n = 1 Then
    s = 5
    Debug.Print x
    Exit Sub
  End If
  s = 1
  P s, 1
End Sub
Sub Main()
  P 0, 0
End Sub`);
		expect(await printed([main])).toEqual([' 5 ']);
	});

	it('sees a module variable written by a default-member Let', async () => {
		const box = cls(
			'CBox',
			`Public Property Let Item(ByVal i As Long, ByVal v As Long)
Attribute Item.VB_UserMemId = 0
  Module1.m = v
End Property
Public Property Get Item(ByVal i As Long) As Long
Attribute Item.VB_UserMemId = 0
  Item = m
End Property`,
		);
		const main = mod(`Public m As Long
Sub P(x As Long)
  Dim v As Variant
  Set v = New CBox
  v(1) = 5
  Debug.Print x
End Sub
Sub Main()
  P m
End Sub`);
		expect(await printed([main, box])).toEqual([' 5 ']);
	});

	it('sees a write through another ByRef parameter aliasing the same variable', async () => {
		const main = mod(`Sub P(x As Long, y As Long)
  y = 7
  Debug.Print x
End Sub
Sub Main()
  Dim m As Long
  P m, m
End Sub`);
		expect(await printed([main])).toEqual([' 7 ']);
	});

	it('keeps the length of a fixed-length string written through ByRef (Excel: [abc] 3)', async () => {
		const src = `Sub P(s As String)
s = "abcdef"
End Sub
Sub Q(s As String)
s = "x"
End Sub
Sub Main()
Dim f As String * 3
P f
Debug.Print "["; f; "]"; Len(f)
Q f
Debug.Print "["; f; "]"; Len(f)
End Sub`;
		expect(await printed(src)).toEqual(['[abc] 3 ', '[x  ] 3 ']);
	});

	it('makes the object of an As New argument when the callee uses it', async () => {
		const main = `Sub P(x As D, ByVal use)
If use Then Debug.Print TypeName(x)
Debug.Print "p"
End Sub
Sub Main()
Dim n As New D
P n, False
P n, True
End Sub`;
		const d = cls('D', 'Private Sub Class_Initialize()\nDebug.Print "init"\nEnd Sub');
		expect(await printed([mod(main), d])).toEqual(['p', 'init', 'D', 'p']);
	});
});
