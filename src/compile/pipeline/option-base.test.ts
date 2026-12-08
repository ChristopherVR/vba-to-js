import { vStr } from 'vba-interpreter/runtime';
import { expect, it } from 'vitest';
import { compileProgram } from './compile';

it('uses the module base only for unqualified Array calls', async () => {
	const p = compileProgram({
		modules: [
			{
				name: 'ArrayBounds',
				kind: 'standard',
				source: `Option Base 1
Function Bounds() As String
    Dim local As Variant, qualified As Variant
    local = Array("a", "b")
    qualified = VBA.Array("c", "d")
    Bounds = LBound(local) & ":" & UBound(local) & "," & LBound(qualified) & ":" & UBound(qualified)
End Function
`,
			},
		],
	});
	try {
		expect(p.diagnostics).toEqual([]);
		expect((await p.run('Bounds')).value).toEqual(vStr('1:2,0:1'));
	} finally {
		p.dispose();
	}
});
