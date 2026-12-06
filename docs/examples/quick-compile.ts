import { vLng } from 'vba-interpreter/runtime';
import { compileProgram } from 'vba-to-js';

const output: string[] = [];
const program = compileProgram({
	modules: [
		{
			name: 'Module1',
			kind: 'standard',
			source: [
				'Function Fib(ByVal n As Long) As Long',
				'    If n < 2 Then Fib = n Else Fib = Fib(n - 1) + Fib(n - 2)',
				'End Function',
				'',
				'Sub Main()',
				'    Debug.Print "Fib(25) ="; Fib(25)',
				'End Sub',
			].join('\r\n'),
		},
	],
	session: { debug: { print: (line) => output.push(line) } },
	limits: { maxMillis: 5_000 },
});

const result = await program.run('Main');
console.log(result.status, output);
// A Function's result comes back as a runtime Value.
const fib = await program.run('Fib', [vLng(30)]);
console.log(fib.status, fib.value);
program.dispose();
