import { compileToSource } from 'vba-to-js';

// compileToSource stops before running: it returns the JavaScript the program would load, with
// the diagnostics and the procedure list. Line tracking is off here to keep the code short.
const { source, diagnostics, procedures } = compileToSource({
	modules: [
		{
			name: 'Module1',
			kind: 'standard',
			source: ['Function Twice(ByVal n As Long) As Long', '    Twice = n * 2', 'End Function'].join(
				'\r\n',
			),
		},
	],
	lineInfo: false,
});

console.log(procedures.map((p) => `${p.module}.${p.name} (${p.kind}, canRun ${p.canRun})`));
console.log(`${diagnostics.length} diagnostics`);
// The function itself, as the generated program defines it:
const start = source.indexOf('function p_');
console.log(source.slice(start, source.indexOf('\n}', start) + 2));
