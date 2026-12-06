import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileProgram } from 'vba-to-js/compile';
import { nodePlatform } from 'vba-to-js/node';

// The macro's files are one folder: it cannot name anything outside it.
const root = mkdtempSync(join(tmpdir(), 'vba-files-'));
const program = compileProgram({
	modules: [
		{
			name: 'Module1',
			kind: 'standard',
			source: [
				'Sub Main()',
				'    MkDir "reports"',
				'    Open "reports\\week1.txt" For Output As #1',
				'    Print #1, "Week 1"',
				'    Print #1, "Done:"; 3; "of"; 4',
				'    Close #1',
				'    Debug.Print Dir("reports\\*.txt")',
				'    Open "..\\outside.txt" For Output As #2',
				'End Sub',
			].join('\r\n'),
		},
	],
	session: {
		// Read-only unless `write` is set; Environ sees only the variables listed in `env`.
		platform: nodePlatform({ root, write: true, env: [] }),
		debug: { print: (line) => console.log(line) },
	},
});

const result = await program.run('Main');
console.log(result.status, result.error?.number, result.error?.description);
console.log(JSON.stringify(readFileSync(join(root, 'reports', 'week1.txt'), 'latin1')));
rmSync(root, { recursive: true, force: true });
