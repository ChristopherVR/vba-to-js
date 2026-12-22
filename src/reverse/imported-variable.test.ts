import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('writes Set for an object of another module', () => {
	const translated = translateModules([
		{ name: 'Store', kind: 'standard', source: 'Public Kept As Variant\nPublic List(2) As Item\n' },
		{ name: 'Item', kind: 'class', source: 'Public Next1 As Item\n' },
		{
			name: 'Use',
			kind: 'standard',
			source: `Sub Main()
    Set Kept = List(1)
    Set Kept = List(1).Next1
End Sub
`,
		},
	]);
	const back = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	const code = back.modules.find((m) => m.name === 'Use')?.code.replaceAll('\r', '');
	expect(code).toContain('Set Kept = List(1)\n');
	expect(code).toContain('Set Kept = List(1).Next1\n');
});
