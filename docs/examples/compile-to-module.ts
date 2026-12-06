import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileToModule } from 'vba-to-js/compile';

const { code, diagnostics } = await compileToModule({
	modules: [
		{
			name: 'Module1',
			kind: 'standard',
			source: ['Sub Main()', '    Debug.Print "Hello from "; Application.Name', 'End Sub'].join(
				'\r\n',
			),
		},
	],
	// Only the names of the host objects; the objects are given when the program runs.
	globals: ['Application'],
});
console.log(diagnostics.length, 'diagnostics; imports:', /^import /m.test(code));

// program.js imports nothing: it carries the runtime it needs, and exports the host API
// (hostClass, vStr and the rest of vba-to-js/host), so the host needs no vba-to-js either.
const dir = mkdtempSync(join(tmpdir(), 'vba-to-js-'));
writeFileSync(join(dir, 'program.js'), code);
const { createProgram, hostClass, vStr } = await import(
	pathToFileURL(join(dir, 'program.js')).href
);

const app = hostClass({ name: 'Application', members: { Name: { get: () => vStr('my app') } } });

const printed: string[] = [];
const program = createProgram({
	globals: { Application: app({}) },
	session: { debug: { print: (line: string) => printed.push(line) } },
});
const result = await program.run('Main');
console.log(result.status, printed);
rmSync(dir, { recursive: true, force: true });
