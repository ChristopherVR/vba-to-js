import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('distinguishes indexing a late-bound result from passing an argument to the method', () => {
	const source = `Option Explicit
Public Sub ReadItems(ByVal lookup As Object, ByVal i As Long)
    Debug.Print lookup.Items, lookup.Items()(i), lookup.Item(i), lookup.GetValues("x")(i)
End Sub
`;
	const translated = translateModules([{ name: 'Reader', kind: 'standard', source }]);
	expect(translated.diagnostics).toEqual([]);
	const file = translated.modules[0];
	if (!file) throw new Error('Expected a translation');
	const reversed = reverseModules([{ fileName: file.fileName, source: file.code }]);
	expect(reversed.diagnostics).toEqual([]);
	expect(reversed.modules[0]?.code).toContain(
		'Debug.Print lookup.Items, lookup.Items()(i), lookup.Item(i), lookup.GetValues("x")(i)',
	);
});
