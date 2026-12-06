import { compileProgram, SandboxValidator } from 'vba-to-js';

// VBA names never reach JavaScript as they are: every name is mangled (`constructor` becomes
// `v_constructor`), so a module cannot name globalThis, eval, Function or a prototype.
const output: string[] = [];
const program = compileProgram({
	modules: [
		{
			name: 'Module1',
			kind: 'standard',
			source: [
				'Sub Main()',
				'    Dim constructor As String, eval As Long',
				'    constructor = "just a variable"',
				'    eval = 42',
				'    Debug.Print constructor; eval; IsEmpty(globalThis); TypeName(process)',
				'End Sub',
			].join('\r\n'),
		},
	],
	session: { debug: { print: (line) => output.push(line) } },
});
console.log((await program.run('Main')).status, output);
program.dispose();

// The second line of defence: SandboxValidator parses generated code before it is evaluated and
// refuses anything the emitter does not write. Hand-written JavaScript does not get through.
const validator = new SandboxValidator();
for (const attempt of [
	'globalThis.fetch("https://example.com")',
	'$.constructor.constructor("return this")()',
	'const v_x = 1; v_x["constructor"]',
]) {
	try {
		validator.validate(attempt);
		console.log('accepted:', attempt);
	} catch (e) {
		console.log('refused:', (e as Error).message);
	}
}
