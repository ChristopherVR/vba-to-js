import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { translateModules } from 'vba-to-js/translate';

const { modules, support } = translateModules([
	{
		name: 'Invoice',
		kind: 'standard',
		source: [
			'Public Function Total(ByVal net As Currency, ByVal rate As Double) As Currency',
			'    Total = Round(net * (1 + rate), 2)',
			'End Function',
			'',
			'Public Sub Report()',
			'    Debug.Print "Total:"; Format(Total(1234.5, 0.15), "#,##0.00")',
			'End Sub',
		].join('\r\n'),
	},
]);

// Write the project out: the modules and vba-helpers.js (with its .d.ts).
const dir = mkdtempSync(join(tmpdir(), 'vba-to-js-'));
for (const file of [...modules, ...support]) writeFileSync(join(dir, file.fileName), file.code);
console.log([...modules, ...support].map((file) => file.fileName));

// Run it: the helpers file is the only thing the module imports.
const at = (name: string) => pathToFileURL(join(dir, name)).href;
const helpers = await import(at('vba-helpers.js'));
const printed: string[] = [];
helpers.configureHelpers({ debug: { print: (line: string) => printed.push(line) } });
const invoice = await import(at('Invoice.ts'));
invoice.Report();
console.log(printed, invoice.Total(100, 0.2));
rmSync(dir, { recursive: true, force: true });
