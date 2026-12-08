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

Friend Property Get Count() As Long
    Count = 42
End Property

Public Property Let Count(ByVal Value As Long)
End Property

Public Sub Pub()
End Sub

Private Sub Internal()
End Sub
`,
		},
	]);
	expect(translated.diagnostics).toEqual([]);
	const source = translated.modules[0]?.code ?? '';
	expect(source).toContain("static readonly '@vba:friend'");
	expect(source).not.toContain('@vba-friend');
	// Strip every comment from this fixture before re-parsing the TypeScript.
	const restored = reverseModules([
		{ fileName: 'CK.ts', source: source.replace(/^\s*\/\/.*$/gm, '') },
	]);
	expect(restored.diagnostics).toEqual([]);
	expect(restored.modules[0]?.code).toContain('Friend Sub Fr()');
	expect(restored.modules[0]?.code).toContain('Friend Property Get Count() As Long');
	expect(restored.modules[0]?.code).toMatch(/Public Property Let Count\(/);
	expect(restored.modules[0]?.code).toContain('Public Sub Pub()');
	expect(restored.modules[0]?.code).toContain('Private Sub Internal()');
	expect(restored.modules[0]?.code).not.toContain('@vba-friend');
});

it('still accepts the original comment protocol when reading older TypeScript', () => {
	const back = reverseModules([
		{
			fileName: 'CK.ts',
			source: `export class CK {
	Fr(): void {
		// @vba-friend
	}

	Pub(): void {
	}
}
`,
		},
	]);
	expect(back.diagnostics).toEqual([]);
	expect(back.modules[0]?.code).toContain('Friend Sub Fr()');
	expect(back.modules[0]?.code).toContain('Public Sub Pub()');
});
