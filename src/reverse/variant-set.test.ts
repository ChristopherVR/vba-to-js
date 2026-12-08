import { createInterpreter } from 'vba-interpreter';
import { vLng } from 'vba-interpreter/runtime';
import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('preserves Set from a Variant for both a variable and a direct return', async () => {
	const original = `Attribute VB_Name = "References"
Option Explicit
Private Function Keep(ByVal source As Variant) As Variant
    Set Keep = source
End Function
Public Function Probe() As Long
    Dim source As New Collection
    Dim alias As Variant
    Set alias = Keep(source)
    source.Add 4
    Probe = alias.Count
End Function
`;
	const translated = translateModules([{ name: 'References', kind: 'standard', source: original }]);
	expect(translated.diagnostics).toEqual([]);
	const code = translated.modules[0]?.code ?? '';
	const reversed = reverseModules([
		{ fileName: 'References.ts', source: code.replace(/^[\t ]*\/\/.*$/gm, '') },
	]);
	expect(reversed.diagnostics).toEqual([]);
	const restored = reversed.modules[0]?.code ?? '';
	expect(restored).toContain('Set Keep = source');
	expect(restored).toContain('Set alias = Keep(source)');
	const program = createInterpreter({
		modules: [{ name: 'References', kind: 'standard', source: restored }],
	});
	try {
		const outcome = await program.run('Probe');
		expect(outcome.ok).toBe(true);
		expect(outcome.value).toEqual(vLng(1));
	} finally {
		program.dispose();
	}
});
