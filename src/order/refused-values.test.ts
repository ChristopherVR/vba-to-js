// What `Len`, `LenB` and `LSet` take, as desktop Excel was seen to compile or refuse it.
import { describe, expect, it } from 'vitest';
import { compileToSource } from '../compile/index';
import { translateModules } from '../translate/index';

const HEAD = `Public Type R
A As Long
Q(2) As Long
End Type
Const CL = 5
Const CS = "abc"
Function FL() As Long: End Function
Function FT() As String: End Function
Function FV(): End Function
`;
const LOCALS =
	'Dim n As Integer, d As Double, s As String, v, b As Boolean, r1 As R, a(2) As Long, va(2), k As New K, o As Object, col As New Collection\n';
const CLASS = 'Public L As Long\nPublic S As String\nProperty Get PV(): End Property\n';

function errors(statement: string): readonly string[][] {
	const modules = [
		{
			name: 'M',
			kind: 'standard' as const,
			source: `${HEAD}Sub Main()\n${LOCALS}${statement}\nEnd Sub\n`,
		},
		{ name: 'K', kind: 'class' as const, source: CLASS },
	];
	const compiled = compileToSource({ modules }).diagnostics;
	const translated = translateModules(modules).modules.flatMap((m) => m.diagnostics);
	return [compiled, translated].map((list) =>
		list.filter((x) => x.severity === 'error').map((x) => x.message),
	);
}

const REFUSED = `5 True #1/1/2000# Nothing -n -s (n+1) n=1 b\u00a0And\u00a0b k\u00a0Is\u00a0Nothing v\u00a0Is\u00a0Nothing
+5 CL FL FL() M.FL() r1.Q a va k.L col col.Count CLng(n) Abs(n) Len(s) Val("5") Rnd UBound(a) Err Err.Number FreeFile
Pmt(0.1,5,100)`;
const TAKEN = `"abc" Null n (n) +n -v v+1 v=1 Not\u00a0v s\u00a0&\u00a0"a" CS FT() FV() r1 r1.A a(1) k.S k.PV o.L CStr(n)
Abs(v) Int(v) Hour(Now) Now CDec(5) Err.Source col(1)`;
const cases = (list: string): string[] =>
	list.split(/[ \n]+/).map((x) => x.replaceAll('\u00a0', ' '));

describe('values that need a variable', () => {
	it.each(cases(REFUSED))('refuses Len(%s)', (e) => {
		for (const name of ['Len', 'LenB'])
			for (const list of errors(`v = ${name}(${e})`))
				expect(list).toEqual(["Variable required - can't assign to this expression"]);
	});

	it.each(cases(TAKEN))('takes Len(%s)', (e) => {
		for (const name of ['Len', 'LenB'])
			for (const list of errors(`v = ${name}(${e})`)) expect(list).toEqual([]);
	});

	it('does not align a record into a String or a Variant', () => {
		for (const target of ['s', 'v'])
			for (const list of errors(`LSet ${target} = r1`)) expect(list).toEqual(['Type mismatch']);
	});
});
