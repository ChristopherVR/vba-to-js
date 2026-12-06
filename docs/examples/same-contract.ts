import { createInterpreter, type VbaProgramOptions } from 'vba-interpreter';
import { compileProgram } from 'vba-to-js';

// One module, two executors: both take the same options and return the same VbaProgram.
const options = (print: (line: string) => void): VbaProgramOptions => ({
	modules: [
		{
			name: 'Module1',
			kind: 'standard',
			source: [
				'Sub Main()',
				'    Dim words As Variant, i As Long, total As Currency',
				'    words = Split("alpha,beta,gamma", ",")',
				'    For i = LBound(words) To UBound(words)',
				'        total = total + Len(words(i)) * 1.25',
				'        Debug.Print UCase$(Left$(words(i), 1)); Mid$(words(i), 2), total',
				'    Next',
				'    Debug.Print Format(total, "0.00"), TypeName(total), 7 \\ 2, -7 Mod 3',
				'End Sub',
			].join('\r\n'),
		},
	],
	session: { debug: { print } },
});

const interpreted: string[] = [];
const compiled: string[] = [];
for (const [make, lines] of [
	[createInterpreter, interpreted],
	[compileProgram, compiled],
] as const) {
	const program = make(options((line) => lines.push(line)));
	await program.run('Main');
	program.dispose();
}
console.log(compiled.join('\n'));
console.log('same output:', compiled.join('\n') === interpreted.join('\n'));
