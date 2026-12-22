// An uncaught error lists the procedures it left, innermost first, each at the statement that was
// running: a call that returned leaves its caller's statement as the place of what fails next.
import { describe, expect, it } from 'vitest';
import type { VbaSourceModule } from 'vba-interpreter/exec';
import { compileProgram } from '../index';

async function stack(source: string, ...classes: [string, string][]): Promise<string[]> {
	const modules: VbaSourceModule[] = [
		{ name: 'M', kind: 'standard', source },
		...classes.map(([name, text]) => ({ name, kind: 'class' as const, source: text })),
	];
	const { error } = await compileProgram({ modules }).run('Main');
	return (error?.stack ?? []).map((f) => `${f.module}.${f.procedure} ${f.line}`);
}

describe('the stack of an uncaught error', () => {
	it('names every calling procedure at its call', async () => {
		const source = `Function Zero(): End Function
Sub Inner(n)
If n = 0 Then
n = 1 / Zero()
End If
Inner n - 1
End Sub
Sub Main()
Dim a: a = Zero()
Inner 2
End Sub`;
		expect(await stack(source)).toEqual(['M.Inner 4', 'M.Inner 6', 'M.Inner 6', 'M.Main 10']);
	});

	it('leaves out what a handler caught', async () => {
		const source = `Sub Bad(): Err.Raise 5: End Sub
Sub Mid1()
On Error GoTo h
Bad
h: Err.Raise 6
End Sub
Sub Main()
On Error Resume Next
Bad
On Error GoTo 0
Mid1
End Sub`;
		expect(await stack(source)).toEqual(['M.Mid1 5', 'M.Main 11']);
	});

	it('is the one of the error, not of a Class_Terminate it caused', async () => {
		const terminate = 'Private Sub Class_Terminate()\nDim x: x = 1\nEnd Sub';
		const source = 'Sub Main()\nDim c As New C\nc.Go\nEnd Sub';
		const c = `Sub Go()\nDim d As New D\nd.Boom\nEnd Sub\n${terminate}`;
		const d = `Sub Boom()\nErr.Raise 1000\nEnd Sub\n${terminate}`;
		expect(await stack(source, ['C', c], ['D', d])).toEqual(['D.Boom 2', 'C.Go 3', 'M.Main 3']);
	});
});
