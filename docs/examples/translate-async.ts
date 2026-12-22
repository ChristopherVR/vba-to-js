import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { translateModules } from 'vba-to-js/translate';

const { modules, support } = translateModules(
	[
		{
			name: 'Fill',
			kind: 'standard',
			source: [
				'Public Function Twice(ByVal n As Long) As Long',
				'    Twice = n * 2',
				'End Function',
				'',
				'Public Sub Main()',
				'    Range("B1").Value = Twice(Range("A1").Value)',
				'    Debug.Print Range("B1").Value',
				'End Sub',
			].join('\r\n'),
		},
	],
	{ async: true },
);
console.log(modules[0]?.code);

// A host whose cells live somewhere else: every member answers with a Promise.
const HOST = `
const cells = new Map([['A1', 21]]);
const cell = (at) => ({
	get Value() { return Promise.resolve(cells.get(at)); },
	async let_Value(value) { cells.set(at, value); },
});
export const host = { Range: async (at) => cell(at) };
`;

const dir = mkdtempSync(join(tmpdir(), 'vba-to-js-'));
for (const file of [...modules, ...support]) writeFileSync(join(dir, file.fileName), file.code);
writeFileSync(join(dir, 'host.js'), HOST);
const at = (name: string) => pathToFileURL(join(dir, name)).href;
const helpers = await import(at('vba-helpers.js'));
helpers.configureHelpers({ debug: { print: (line: string) => console.log(line) } });
const fill = await import(at('Fill.ts'));
await fill.Main();
rmSync(dir, { recursive: true, force: true });
