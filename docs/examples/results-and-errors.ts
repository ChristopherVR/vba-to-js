import type { VbaRunResult } from 'vba-interpreter';
import { compileProgram } from 'vba-to-js';

const program = compileProgram({
	modules: [
		{
			name: 'Module1',
			kind: 'standard',
			source: [
				'Sub Works()',
				'    Debug.Print "fine"',
				'End Sub',
				'Sub Divide()',
				'    Dim d As Long',
				'    Debug.Print 1 / d',
				'End Sub',
				'Sub Quits()',
				'    End',
				'End Sub',
			].join('\r\n'),
		},
		{
			// A module with a compile error: its procedures cannot run, the others still can.
			name: 'Broken',
			kind: 'standard',
			source: ['Sub Oops()', '    If True Then', 'End Sub'].join('\r\n'),
		},
	],
	session: { debug: { print: () => {} } },
});

// `message` describes how the run ended when it did not complete; `error` is the VBA error.
const show = (r: VbaRunResult) => {
	const where = r.error?.line ? ` at ${r.error.module} line ${r.error.line}` : '';
	const why = r.message ?? (r.error ? `error ${r.error.number}, ${r.error.description}` : '');
	return `${r.status} (ok ${r.ok})${why ? `: ${why}` : ''}${where}`;
};

console.log(program.diagnostics.map((d) => `${d.module} line ${d.span.start.line}: ${d.message}`));
console.log(program.procedures().map((p) => `${p.name}: canRun ${p.canRun}`));
for (const name of ['Works', 'Divide', 'Quits', 'Oops'])
	console.log(name, '->', show(await program.run(name)));
program.dispose();
