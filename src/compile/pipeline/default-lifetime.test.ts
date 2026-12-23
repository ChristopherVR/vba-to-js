// Reading an object's default member runs code of the program: what a statement has evaluated is
// held meanwhile, as while a call it writes runs (operand-lifetime.test.ts).
import { describe, expect, it } from 'vitest';
import { hostClass, vLng } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions } from '../index';
import { DEBUGGED } from '../test-support/run-vba';

const CLASS = `Public N, O As Item
Private Gone As Boolean
Public Sub Check()
  If Gone Then Debug.Print "used " & N & " after its Terminate"
End Sub
Public Sub Take(ByVal a, ByVal k As Long)
  a.Check: Debug.Print k
End Sub
Public Property Let L(ByVal k As Long, ByVal x As Long)
  Check: Debug.Print k & x
End Property
Private Sub Class_Terminate()
  Debug.Print "t" & N: Gone = True
End Sub`;
const DROPS = `Attribute VB_Name = "Drops"
Public Property Get Value()
Attribute Value.VB_UserMemId = 0
  V = Empty: Set G = Nothing: Value = 0
End Property`;
const MODULE = `Type T
  O As New Fresh
End Type
Public V, G As Item, D As Drops, R As T, K As New Item
Function Mk(n) As Item
  Set Mk = New Item: Mk.N = n
End Function
Sub Show(a, Optional b)
  a.Check
End Sub
Sub Long_(a, ByVal b As Long)
  a.Check
End Sub
Sub ByVal_(ByVal a, ByVal b As Long)
  a.Check
End Sub
Sub Order(ByVal a As Long, ByVal b As Long): End Sub`;

async function run(
	statement: string,
	async = false,
	options: Partial<CompileOptions> = {},
): Promise<string> {
	const out: string[] = [];
	const answer = async ? Promise.resolve(vLng(1)) : vLng(1);
	const Host = hostClass<null>({ name: 'Host', members: { Num: { get: () => answer } } })(null);
	const r = await compileProgram({
		...options,
		modules: [
			{
				name: 'M',
				kind: 'standard',
				source: `${MODULE}
Sub Main()
  Set D = New Drops: V = Array(Mk("v")): K.N = "k": Set G = Mk("g")
  ${statement}
  Debug.Print "next"
End Sub`,
			},
			{ name: 'Item', kind: 'class', source: CLASS },
			{ name: 'Drops', kind: 'class', source: DROPS },
			{
				name: 'Fresh',
				kind: 'class',
				source: 'Public N\nPrivate Sub Class_Initialize()\n  V = Empty: N = Host.Num\nEnd Sub',
			},
		],
		globals: { Host },
		session: { debug: { print: (line) => void out.push(line.trim()) } },
	}).run('Main');
	if (r.status !== 'completed') out.push(`${r.status} ${r.error?.number}`);
	return out.join(', ');
}

const CASES: [statement: string, expected: string][] = [
	['Show V(0), D + 1', 'tg, tv, next'],
	['Show V(0), -D', 'tg, tv, next'],
	['Show V(0), CStr(D)', 'tg, tv, next'],
	['Show V(0), R.O.N', 'tv, next'],
	['Show V(D)', 'tg, tv, next'],
	['Show V(CLng(D))', 'tg, tv, next'],
	['V(D).Check', 'tg, tv, next'],
	['V(D + 0).Check', 'tg, tv, next'],
	['Long_ V(0), D', 'tg, tv, next'],
	['ByVal_ G, D', 'tv, tg, next'],
	['K.Take V(D), D', 'tg, 0, tv, next'],
	['Mk("a").L(D) = D', 'tv, tg, 00, ta, next'],
	['V(0).L(1) = D', 'tg, 10, tv, next'],
	['V(0).N = D', 'tg, t0, next'],
	['G.N = D', 'tv, t0, next'],
	['Set K.O = V(D): K.O.Check', 'tg, next'],
	['IIf(D = 0, V(0), 1).Check', 'tv, tg, runtime 13'],
	['IIf(D, 1, V(0)).Check', 'tg, tv, next'],
	['Array(V(0), D + 0)(0).Check', 'tg, tv, next'],
	['Dim a: a = Array(1): Set a(D) = G: a(0).Check', 'tv, next, tg'],
	['Debug.Print V(D) Is G', 'tg, False, tv, next'],
];

describe('what a statement evaluated before a default member', () => {
	it.each(CASES)('%s', async (statement, expected) => {
		expect(await run(statement)).toBe(expected);
		expect(await run(statement, true)).toBe(expected);
		expect(await run(statement, false, DEBUGGED)).toBe(expected);
		expect(await run(statement, true, DEBUGGED)).toBe(expected);
	});
	it('converts an argument before the default member of a later one is read', async () => {
		expect(await run('On Error Resume Next: Order "x", D: Debug.Print Err.Number')).toBe(
			'13, next',
		);
	});
	it('passes an As New variable by value where its Class_Initialize waits', async () => {
		const late = 'Dim o As Object, f As New Fresh: Set o = K: On Error Resume Next: o.Take f, 1';
		const own = 'Dim o As Object: Set o = K: On Error Resume Next: o.Take R.O, 1';
		for (const s of [late, own])
			for (const options of [{}, DEBUGGED])
				expect(await run(`${s}: Debug.Print Err.Number`, true, options)).toBe('tv, 438, next');
	});
	it('lets go of what an object holds when an error leaves its Class_Terminate', async () => {
		const out: string[] = [];
		await compileProgram({
			modules: [
				{
					name: 'M',
					kind: 'standard',
					source:
						'Sub Main()\nDim a As New A: Set a.O = New B: Set a = Nothing: Debug.Print "next"\nEnd Sub',
				},
				{
					name: 'A',
					kind: 'class',
					source: 'Public O\nPrivate Sub Class_Terminate()\nErr.Raise 9\nEnd Sub',
				},
				{
					name: 'B',
					kind: 'class',
					source: 'Private Sub Class_Terminate()\nDebug.Print "t"\nEnd Sub',
				},
			],
			session: { debug: { print: (line) => void out.push(line) } },
		}).run('Main');
		expect(out).toEqual(['t', 'next']);
	});
});
