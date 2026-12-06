import { compileProgram } from 'vba-to-js';

const modules = [
	{
		name: 'Module1',
		kind: 'standard' as const,
		source: [
			'Sub Main()',
			'    Dim items(1 To 3) As Long',
			'    Debug.Print "before"',
			'    items(4) = 1',
			'End Sub',
		].join('\r\n'),
	},
];

// With line tracking (the default), an untrapped error says where it happened.
for (const lineInfo of [true, false]) {
	const program = compileProgram({ modules, lineInfo, session: { debug: { print: () => {} } } });
	const { error } = await program.run('Main');
	const where = error?.line ? `${error.module} line ${error.line}` : 'no line';
	console.log(`lineInfo ${lineInfo}: error ${error?.number}, ${error?.description}, ${where}`);
	program.dispose();
}
