// Places declared As New ([MS-VBAL] 5.2.3.1): reading one makes its object, and waits when its
// Class_Initialize waits on a host.
import { describe, expect, it } from 'vitest';
import { hostClass, vLng, type Value } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions } from '../index';
import { DEBUGGED } from '../test-support/run-vba';

describe('an As New place whose Class_Initialize waits on its host', () => {
	const CLASS = `Public N
Private Sub Class_Initialize()
  N = Host.Num()
End Sub`;
	const CASES = [
		'Dim a(2) As New C, i: i = 1: Debug.Print a(1).N; a(i + 1).N',
		'Dim r As T: Debug.Print r.O.N: r.O.N = 5: Debug.Print r.O.N',
		'With r2.O: Debug.Print .N: End With',
		'Dim o As New C: Show o: Set o = Nothing: Show o',
		'Dim a(2) As New C, r As T: Show a(0): Show r.O',
		'Dim o As New C: Debug.Print TypeName(Host.Same(o))',
		'Dim a(1) As New C: Debug.Print TypeName(Host.Same(a(0)))',
		'Dim a(1) As New C, r As T, o As New C: Each_ a(0), r.O, o',
		'Dim a(1) As New C, r As T: Debug.Print TypeName(Host.Same(x:=a(0))); TypeName(Host.Same(x:=r.O))',
	];
	const main = async (body: string, later: boolean, options: Partial<CompileOptions> = {}) => {
		const out: string[] = [];
		const answer = (v: Value) => (later ? Promise.resolve(v) : v);
		const Host = hostClass<null>({
			name: 'Host',
			members: {
				Num: { get: () => answer(vLng(3)) },
				Same: { params: ['x'], get: (_s, [x]) => answer(x as Value) },
			},
		})(null);
		const r = await compileProgram({
			...options,
			modules: [
				{
					name: 'M',
					kind: 'standard',
					source: `Type T
  O As New C
End Type
Dim r2 As T
Sub Show(x): Debug.Print x.N: End Sub
Sub Each_(ParamArray p())
  Dim i: Debug.Print UBound(p)
  For i = 0 To 2: Debug.Print p(i).N: Show p(i): Next
End Sub
Sub Main()
${body}
End Sub`,
				},
				{ name: 'C', kind: 'class', source: CLASS },
			],
			globals: { Host },
			session: { debug: { print: (line: string) => void out.push(line) } },
		}).run('Main');
		return { out, error: r.error?.number };
	};
	it.each(CASES)('%s', async (body) => {
		const sync = await main(body, false);
		expect(sync.error).toBeUndefined();
		expect(sync.out.length).toBeGreaterThan(0);
		expect(await main(body, true)).toEqual(sync);
		expect(await main(body, true, DEBUGGED)).toEqual(sync);
	});
});
