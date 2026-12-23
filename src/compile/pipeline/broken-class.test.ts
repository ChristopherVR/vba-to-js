// A class whose property procedures disagree about their types does not compile: its object can be
// made, and using it raises the compile error, which On Error cannot trap, unless
// the call itself is wrong. The numbers of a class that does compile are in `__programs__/programs.txt`.
import { describe, expect, it } from 'vitest';
import { hostClass } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions } from '../index';
import { DEBUGGED, runVba } from '../test-support/run-vba';

const CLASS = `Public F As Long
Public Property Get V() As Long
V = 3
End Property
Public Property Let V(ByVal x As String)
Debug.Print "let"
End Property
Public Sub M()
Debug.Print "m"
End Sub`;

async function run(statement: string, options: Partial<CompileOptions> = {}) {
	const output: string[] = [];
	const program = compileProgram({
		...options,
		modules: [
			{
				name: 'M',
				kind: 'standard',
				source: `Sub Main()
On Error Resume Next
Dim o As Object: Set o = New C: Debug.Print "made"; Err.Number
${statement}
Debug.Print "after"; Err.Number
End Sub`,
			},
			{ name: 'C', kind: 'class', source: CLASS },
		],
		session: { debug: { print: (line: string) => void output.push(line) } },
	});
	const { status } = await program.run('Main');
	return { output, status, codes: program.diagnostics.length };
}

describe('a class with inconsistent property procedures', () => {
	it.each(['o.V = 5', 'Debug.Print o.V', 'o.M', 'o.M 1', 'o.V'])('%s', async (statement) => {
		for (const options of [{}, DEBUGGED])
			expect(await run(statement, options)).toEqual({
				output: ['made 0 '],
				status: 'compile',
				codes: 1,
			});
	});

	it.each([
		['o.Missing', 438],
		['Set o.V = o', 450],
		['o.V(1) = 2', 450],
	])('checks the member and its arguments first: %s', async (statement, number) => {
		for (const options of [{}, DEBUGGED])
			expect(await run(statement, options)).toEqual({
				output: ['made 0 ', `after ${number} `],
				status: 'completed',
				codes: 1,
			});
	});

	it('still holds its fields', async () => {
		for (const options of [{}, DEBUGGED])
			expect(await run('o.F = o.F + 5: Debug.Print o.F', options)).toEqual({
				output: ['made 0 ', ' 5 ', 'after 0 '],
				status: 'completed',
				codes: 1,
			});
	});
});

it('calls the procedures of a document module that compiles late', async () => {
	const doc = hostClass({ name: 'Worksheet', members: {} })({});
	const source = `Sub Show()
Dim o As Object: Set o = Me: o.Hello 2
End Sub
Public Sub Hello(ByVal n As Long)
Debug.Print "hello"; n
End Sub`;
	const r = await runVba([{ name: 'Doc', kind: 'document', source }], 'Doc.Show', {
		documentObjects: { Doc: doc },
	});
	expect(r.output).toEqual(['hello 2 ']);
});
