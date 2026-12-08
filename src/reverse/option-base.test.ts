import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runTranslated, translateCase, type CorpusCase } from '../translate/test-support/corpus';

const source = `Option Base 1
Sub Main()
    Dim local As Variant, qualified As Variant
    local = Array("a", "b")
    qualified = VBA.Array("c", "d")
    ConformanceOutput.Add LBound(local) & ":" & UBound(local) & "," & LBound(qualified) & ":" & UBound(qualified)
End Sub
`;

it('runs translated one- and zero-based Array calls and keeps both spellings on return', async () => {
	const fixture: CorpusCase = {
		name: 'translated_qualified_array_bounds',
		modules: [{ name: 'Conformance', kind: 'standard', source }],
		isFunction: false,
		expected: undefined,
	};
	const modules = translateCase(fixture);
	expect(modules[0]?.diagnostics).toEqual([]);
	expect(await runTranslated(fixture, modules, undefined)).toMatchObject({
		output: ['1:2,0:1'],
		error: null,
	});
	const translated = modules[0];
	if (!translated) throw new Error('Expected a translation');
	// Use the public helper specifier so the reverse translator recognizes the helper imports.
	const code = translated.code.replace(
		/from '[^']*\/helpers\/index\.ts'/u,
		"from 'vba-to-js/helpers'",
	);
	const restored = reverseModules([{ fileName: translated.fileName, source: code }]);
	expect(restored.modules[0]?.code).toMatch(/Option Base 1/);
	expect(restored.modules[0]?.code).toMatch(/local = Array\("a", "b"\)/);
	expect(restored.modules[0]?.code).toMatch(/qualified = VBA\.Array\("c", "d"\)/);
});
