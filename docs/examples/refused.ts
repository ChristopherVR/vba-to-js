import { compileProgram } from 'vba-to-js';

// What a macro cannot do: each attempt ends with the error VBA would give, never with access to
// the machine.
const attempts: Record<string, string> = {
	FileIO: 'Open "C:\\data.txt" For Output As #1',
	Shell: 'Shell "notepad.exe"',
	CreateObject: 'Set fso = CreateObject("Scripting.FileSystemObject")',
	Kill: 'Kill "C:\\data.txt"',
};

const program = compileProgram({
	modules: [
		{
			name: 'Module1',
			kind: 'standard',
			source: Object.entries(attempts)
				.map(([name, line]) =>
					[`Sub Try${name}()`, '    Dim fso As Object', `    ${line}`, 'End Sub'].join('\r\n'),
				)
				.join('\r\n'),
		},
	],
});

for (const name of Object.keys(attempts)) {
	const result = await program.run(`Try${name}`);
	const why = result.message ?? `error ${result.error?.number}, ${result.error?.description}`;
	console.log(`${name}: ${result.status}: ${why}`);
}
program.dispose();
