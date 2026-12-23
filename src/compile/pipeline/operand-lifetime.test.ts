// An object a statement has already evaluated lives until the statement has used it, even when the
// rest of the statement drops the last variable that held it; and what a module or an instance
// that was let go holds afterwards is still counted.
import { describe, expect, it } from 'vitest';
import { EMPTY, hostClass } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions } from '../index';
import { DEBUGGED } from '../test-support/run-vba';

const CLASS = `Public N
Public O As C
Public Sub Take(x)
  Debug.Print "take " & N
End Sub
Public Property Let P(i, x)
  Debug.Print "let " & N
End Property
Public Property Set S(i, x)
  Debug.Print "set " & x.N
End Property
Public Property Let L(i, x)
  Debug.Print "let " & x(0).N
End Property
Private Sub Class_Terminate()
  Debug.Print "t" & N
End Sub`;
const KEEPER = `Public Sub Fill()
  Set G = Mk("k")
End Sub
Public Sub Late()
  Dim o As Object: Set o = G
  With New Collection
    .Add o: Set o = Nothing
    .Item(1).Take Drop()
    .Remove 1
  End With
End Sub`;
const LATER = `Function Later()
  Host.Wait: Drop
End Function`;
const COMMON = `Public G As C
Public V As Variant
Public Type T
  O As C
  Any As Variant
End Type
Public Rec As T
Public Kept As New C
Public Recs(1) As T
Function Mk(n) As C
  Set Mk = New C: Mk.N = n
End Function
Function Drop()
  Set G = Nothing: V = Empty: Dim r As T: Rec = r
  Debug.Print "dropped"
End Function
Sub Show(ByVal a, b)
  Debug.Print a.N
End Sub
Sub ShowRef(a, b)
  Debug.Print a.N
End Sub
Function Zero()
  Drop
  Zero = 0
End Function
Function DropFor(n) As C
  Set DropFor = Mk(n): Drop
End Function
Sub ShowRest(ParamArray p())
  Debug.Print p(0).N
End Sub
`;

async function output(body: string, options: Partial<CompileOptions> = {}): Promise<string> {
	const out: string[] = [];
	const program = compileProgram({
		...options,
		modules: [
			{ name: 'M', kind: 'standard', source: `${COMMON}Sub Main()\n${body}\nEnd Sub` },
			{ name: 'C', kind: 'class', source: CLASS },
			{ name: 'K', kind: 'class', source: KEEPER },
			...(options.modules ?? []),
		],
		session: { debug: { print: (line) => void out.push(line.trim()) } },
	});
	const r = await program.run('Main');
	if (r.status !== 'completed') out.push(`${r.status} ${r.error?.description}`);
	return out.join(', ');
}

const CASES: [statement: string, expected: string][] = [
	['V = Array(Mk("v")): Show V(0), Drop()', 'dropped, v, tv, next'],
	['V = Array(Mk("v")): ShowRef V(0), Drop()', 'dropped, v, tv, next'],
	['V = Array(Mk("v")): ShowRest V(0), Drop()', 'dropped, v, tv, next'],
	['V = Array(Mk("v")): Debug.Print IIf(True, V(0), Drop()).N', 'dropped, v, tv, next'],
	[
		'Dim x: V = Array(Mk("v")): x = Array(V, Drop()): Debug.Print x(0)(0).N',
		'dropped, v, next, tv',
	],
	['Set G = Mk("a"): G.Take Drop()', 'dropped, take a, ta, next'],
	['Dim o As Object: Set o = New K: o.Fill: o.Late', 'dropped, take k, tk, next'],
	['Set G = Mk("a"): G.P(Drop()) = 1', 'dropped, let a, ta, next'],
	['Set G = Mk("a"): Set G.O = DropFor("b")', 'dropped, ta, tb, next'],
	['V = Array(Mk("v")): Show V(0), 1 / 0', 'next, tv'],
	['V = Array(Mk("v")): Set Kept.S(Drop()) = V(0)', 'dropped, set v, tv, next'],
	['V = Array(Mk("v")): Kept.L(Drop()) = V', 'dropped, let v, tv, next'],
	[
		'Dim o As Object: Set o = Kept: V = Array(Mk("v")): Set o.S(V(0)) = DropFor("b")',
		'dropped, set b, tb, tv, next',
	],
	['V = Array(Mk("v")): Debug.Print V(0) Is DropFor("b")', 'dropped, False, tb, tv, next'],
	['V = Array(Mk("v")): Debug.Print V(Zero()).N', 'dropped, v, tv, next'],
	['V = Array(Mk("v")): Set Recs(Zero()).O = V(0)', 'dropped, next'],
	[
		'V = Array(Mk("v")): Dim a(1) As C: Set a(Zero()) = V(0): Debug.Print a(0).N',
		'dropped, v, next, tv',
	],
	['V = Array(Mk("v")): ShowRef V(Zero()), 1', 'dropped, v, tv, next'],
];

describe('an evaluated operand', () => {
	it.each(CASES)('%s', async (statement, expected) => {
		const body = `On Error Resume Next\n${statement}\nDebug.Print "next"\nV = 0`;
		expect(await output(body)).toBe(expected);
		expect(await output(body, DEBUGGED)).toBe(expected);
	});

	it('is held while a host answers later', async () => {
		const Host = hostClass<null>({
			name: 'Host',
			members: { Wait: { call: () => Promise.resolve(EMPTY) } },
		})(null);
		const body = 'V = Array(Mk("v")): Show V(0), Later()\nDebug.Print "next"';
		const later = { name: 'L', kind: 'standard' as const, source: LATER };
		expect(await output(body, { globals: { Host }, modules: [later] })).toBe(
			'dropped, v, tv, next',
		);
	});
});

describe('what goes on after its variables were let go', () => {
	it('counts what a form procedure stores after Unload Me', async () => {
		const form = `Private a(1) As C, r As T
Public Sub Fill()
  Static s(1) As C
  Set a(0) = Mk("a"): Set r.O = Mk("r"): Set s(0) = Mk("s")
  Unload Me
  Debug.Print "unloaded"
  Set a(1) = Mk("a2"): Set s(1) = Mk("s2"): Set r.O = Mk("r2")
  Debug.Print a(1).N, s(1).N, r.O.N
End Sub`;
		const object = hostClass<null>({ name: 'UserForm', members: {} })(null);
		const seen = await output('Dialog.Fill: Debug.Print "next"', {
			modules: [{ name: 'Dialog', kind: 'document', source: form }],
			documentObjects: { Dialog: object },
			lazyUserForms: ['dialog'],
			unloadUserForm: () => true,
		});
		expect(seen.replace(/ +/g, ' ')).toBe('ta, tr, ts, unloaded, a2 s2 r2, next');
	});
});
