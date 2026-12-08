import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('round-trips a Friend class member without changing neighboring members', () => {
	const translated = translateModules([
		{
			name: 'CK',
			kind: 'class',
			source: `Attribute VB_Name = "CK"
Option Explicit

Friend Sub Fr()
End Sub

Public Sub Pub()
End Sub

Private Sub Internal()
End Sub
`,
		},
	]);
	expect(translated.diagnostics).toEqual([]);
	const restored = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(restored.diagnostics).toEqual([]);
	expect(restored.modules[0]?.code).toContain('Friend Sub Fr()');
	expect(restored.modules[0]?.code).toContain('Public Sub Pub()');
	expect(restored.modules[0]?.code).toContain('Private Sub Internal()');
	expect(restored.modules[0]?.code).not.toContain('@vba-friend');
});
