import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { translateModules } from 'vba-to-js/translate';

const { modules, support } = translateModules(
	[
		{
			name: 'Ledger',
			kind: 'standard',
			source: `Public Price As Currency
Public Function Count() As LongLong
    Count = CLngLng("9007199254740993")
End Function
Public Function NewAccount() As Account
    Set NewAccount = New Account
    NewAccount.Balance = Price
End Function`,
		},
		{ name: 'Account', kind: 'class', source: 'Public Balance As Currency' },
	],
	{ exactNumbers: 'bigint' },
);

const dir = mkdtempSync(join(tmpdir(), 'vba-to-js-'));
for (const file of [...modules, ...support]) writeFileSync(join(dir, file.fileName), file.code);
const { exact, NewAccount } = await import(pathToFileURL(join(dir, 'Ledger.ts')).href);

console.log(typeof exact.Count(), String(exact.Count()));
exact.Price = '900000000000000.0001';
console.log(exact.Price);
console.log(NewAccount().exact.Balance);
rmSync(dir, { recursive: true, force: true });
