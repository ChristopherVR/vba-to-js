// An assignment between records stores fields into the target's own storage, so what refers to it (an
// address, a With block, a ByRef parameter) still does afterwards.
import { expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

const SOURCE = `
    Type P
    X As Long
    Y As String
    End Type
    Type Q
    A(2) As P
    B As P
    End Type
    Sub Main()
    Dim a(3) As P, n As P, m() As P, z, k, q As Q, c As P
    z = VarPtr(a(1)): k = VarPtr(a(1).X)
    n.X = 5: n.Y = "s"
    a(1) = n
    Debug.Print VarPtr(a(1)) = z; VarPtr(a(1).X) = k; a(1).X; a(1).Y
    With a(2)
    a(2) = n
    .X = 9
    End With
    Debug.Print a(2).X; n.X
    z = VarPtr(q.A(1).X): k = VarPtr(q.B.X)
    q.A(1) = n: q.B = n
    Debug.Print VarPtr(q.A(1).X) = z; VarPtr(q.B.X) = k
    z = VarPtr(q.A(1).X)
    Dim q2 As Q
    q = q2
    Debug.Print VarPtr(q.A(1).X) = z; q.A(1).X
    ReDim m(2)
    z = VarPtr(m(1).X): m(1) = a(2): Debug.Print VarPtr(m(1).X) = z; m(1).X
    z = VarPtr(m(1).X): m(1) = F(): Debug.Print VarPtr(m(1).X) = z; m(1).X
    Swap a(1), a(2)
    Debug.Print a(1).X; a(2).X
    End Sub
    Function F() As P
    F.X = 77
    End Function
    Sub Swap(x As P, y As P)
    Dim t As P, z
    z = VarPtr(x.X)
    t = x: x = y: y = t
    Debug.Print VarPtr(x.X) = z
    End Sub
`;

it('keeps the storage of a record that is assigned to', async () => {
	for (const async of [false, true]) {
		const modules = [{ name: 'M', kind: 'standard' as const, source: SOURCE }];
		const run = await translateAndRun(modules, 'M', 'Main', {}, {}, { async });
		expect(run.error).toBeNull();
		expect(run.printed).toEqual([
			'TrueTrue 5 s',
			' 9  5 ',
			'TrueTrue',
			'True 0 ',
			'True 9 ',
			'True 77 ',
			'True',
			' 9  5 ',
		]);
	}
});
