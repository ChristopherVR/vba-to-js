import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('retains the explicit evaluation that passes a ByRef argument by copy', () => {
	const source = `Option Explicit
Sub DoubleIt(n As Long)
    n = n * 2
End Sub
Sub Main()
    Dim amount As Long
    amount = 3
    DoubleIt (amount)
    DoubleIt amount
End Sub
`;
	const translated = translateModules([{ name: 'Amounts', kind: 'standard', source }]);
	expect(translated.diagnostics).toEqual([]);
	const file = translated.modules[0];
	if (!file) throw new Error('Expected a translation');
	expect(file.code).toContain('DoubleIt(refCopy(amount.value))');

	const back = reverseModules([{ fileName: file.fileName, source: file.code }]);
	expect(back.diagnostics).toEqual([]);
	expect(back.modules[0]?.code).toMatch(/DoubleIt \(amount\)\s+DoubleIt amount/);
});
