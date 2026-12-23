// What a statement runs after its host answered later joins the run: events raised, default
// members, procedures and runs its host starts. A queue behind the run would never get to them.
import { describe, expect, it } from 'vitest';
import { hostClass, toStr, vLng, type EventSink, type Value } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions } from '../index';
import { DEBUGGED } from '../test-support/run-vba';

const SOURCE = `Public WithEvents S As Source
Public Total
Private Sub S_Fired(n)
  Debug.Print "fired" & n: n = n + 1: Total = Total + Host.Num()
End Sub
Private Sub S_Ended()
  Debug.Print "ended"
End Sub`;
const EVENTS = `Public Event Fired(n)
Public Event Ended()
Private V
Public Sub Fire(ByVal n)
  RaiseEvent Fired(n): Debug.Print "after" & n
End Sub
Public Property Get P(n)
  RaiseEvent Fired(n): P = n
End Property
Public Property Let P(n, x)
  RaiseEvent Fired(x): V = x
End Property
Public Property Set Q(n, x)
  RaiseEvent Fired(n)
End Property
Public Sub Leave()
  RaiseEvent Ended
End Sub`;
const VALUE = `Attribute VB_Name = "D"
Public Property Get Value()
Attribute Value.VB_UserMemId = 0
  Debug.Print "get": Value = 5
End Property
Public Property Let Value(x)
  Debug.Print "let" & x
End Property`;
const LAST = `Public Of As Source
Private Sub Class_Terminate()
  Of.Leave
End Sub`;

async function run(
	body: string,
	async: boolean,
	options: Partial<CompileOptions> = {},
): Promise<string> {
	const out: string[] = [];
	const later = (v: Value) => (async ? new Promise<Value>((r) => setTimeout(r, 1, v)) : v);
	const sinks = new Set<EventSink>();
	const button = hostClass<null>({
		name: 'Button',
		members: {},
		connect: (_s, sink) => {
			sinks.add(sink);
			return () => sinks.delete(sink);
		},
	})(null);
	const Host = hostClass<null>({
		name: 'Host',
		defaultMember: 'Num',
		members: {
			Num: { get: () => later(vLng(2)), let: () => void later(vLng(0)) },
			Run: {
				call: async (_s, [name]) => {
					const r = await program.run(toStr(name as Value));
					return r.value ?? vLng(-1);
				},
			},
			Click: {
				call: async () => {
					for (const s of sinks) await s.fire(button, 'Click', []);
					return vLng(1);
				},
			},
		},
	})(null);
	const program = compileProgram({
		...options,
		modules: [
			{
				name: 'M',
				kind: 'standard',
				source: `Public L As New Listener, H As New Source, D As New D
Private n
Function Inner(): n = n + 1: Inner = n: Debug.Print "inner" & n: End Function
Function Take(a, b): Take = a + b: End Function
Sub Main()
  Dim o As Object, v: Set o = D: Set L.S = H
  ${body}
  Debug.Print "end"; L.Total
End Sub`,
			},
			{ name: 'Listener', kind: 'class', source: SOURCE },
			{ name: 'Source', kind: 'class', source: EVENTS },
			{ name: 'D', kind: 'class', source: VALUE },
			{ name: 'Last', kind: 'class', source: LAST },
			{
				name: 'Sheet1',
				kind: 'document',
				source: `Private WithEvents B As Button
Public Sub Hook(): Set B = TheButton: End Sub
Private Sub B_Click(): Debug.Print "click" & Host.Num(): End Sub`,
			},
		],
		globals: { Host, TheButton: button },
		documentObjects: { Sheet1: hostClass<null>({ name: 'Worksheet', members: {} })(null) },
		session: { debug: { print: (line) => void out.push(line.trim()) } },
		limits: { maxMillis: 400 },
	});
	const r = await program.run('Main');
	if (r.status !== 'completed') out.push(`${r.status} ${r.error?.description ?? r.message}`);
	return out.join(', ');
}

const CASES: [statement: string, expected: string][] = [
	['H.Fire Host.Num()', 'fired2, after3, end 2'],
	['Debug.Print H.P(Host.Num())', 'fired2, 3, end 2'],
	['H.P(1) = Host.Num()', 'fired2, end 2'],
	['H.P(Host.Num()) = Host.Num() + Host.Num()', 'fired4, end 2'],
	['Set H.Q(Host.Num()) = H', 'fired2, end 2'],
	['Set o = H: o.Fire Host.Num()', 'fired2, after3, end 2'],
	['Debug.Print Host.Num() + o', 'get, 7, end'],
	['Debug.Print Host + o', 'get, 7, end'],
	['Debug.Print Len(Host & o); CStr(o) & Host.Num()', 'get, get, 2 52, end'],
	['o = Host.Num()', 'let2, end'],
	['o = Host', 'let2, end'],
	['Dim a(9): a(Host.Num()) = 1: Debug.Print a(Host.Num()); a(Host) + o', 'get, 1  6, end'],
	['Debug.Print Host.Run("Inner") + Host.Run("Inner")', 'inner1, inner2, 3, end'],
	['Debug.Print Take(Host.Num(), Host.Run("Inner"))', 'inner1, 3, end'],
	['Sheet1.Hook: Debug.Print Take(Host.Num(), Host.Click()) + o', 'click2, get, 8, end'],
	['Dim t As New Last: Set t.Of = H: v = Take(Host.Num(), 1): Set t = Nothing', 'ended, end'],
	['With New Last: Set .Of = H: End With: v = Take(Host.Num(), 1): Debug.Print v', 'ended, 3, end'],
];

describe('after a host answered later', () => {
	it.each(CASES)('%s', async (statement, expected) => {
		expect(await run(statement, false)).toBe(expected);
		expect(await run(statement, true)).toBe(expected);
		expect(await run(statement, false, DEBUGGED)).toBe(expected);
		expect(await run(statement, true, DEBUGGED)).toBe(expected);
	});
});
