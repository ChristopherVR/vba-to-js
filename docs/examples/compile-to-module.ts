import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileToModule } from 'vba-to-js/compile';
import { hostClass, vStr } from 'vba-to-js/host';

// A host object the macro reads: Application.Name.
const app = hostClass({ name: 'Application', members: { Name: { get: () => vStr('my app') } } });
const Application = app({});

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
	globals: { Application },
});
console.log(diagnostics.length, 'diagnostics; imports:', /^import /m.test(code));

// program.js imports nothing: it carries the runtime it needs. It also exports hostClass, vStr
// and the rest of vba-to-js/host, for a host that runs it without vba-to-js installed.
const dir = mkdtempSync(join(tmpdir(), 'vba-to-js-'));
writeFileSync(join(dir, 'program.js'), code);
const { createProgram } = await import(pathToFileURL(join(dir, 'program.js')).href);

const printed: string[] = [];
const program = createProgram({
	globals: { Application },
	session: { debug: { print: (line: string) => printed.push(line) } },
});
const result = await program.run('Main');
console.log(result.status, printed);
rmSync(dir, { recursive: true, force: true });
