import { expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { translateModules } from './index';

it('keeps module constants private unless the VBA declaration is explicitly Public', () => {
	const translated = translateModules([
		{
			name: 'Limits',
			kind: 'standard',
			source: `Const ImplicitPrivate As Long = 1
Private Const ExplicitPrivate As Long = 2
Public Const PublicLimit As Long = 4

Public Function Total() As Long
    Total = ImplicitPrivate + ExplicitPrivate + PublicLimit
End Function
`,
		},
		{
			name: 'Consumer',
			kind: 'standard',
			source: `Public Function ReadPublicLimit() As Long
    ReadPublicLimit = Limits.PublicLimit
End Function
`,
		},
	]);
	expect(translated.diagnostics).toEqual([]);
	const limits = translated.modules.find((m) => m.name === 'Limits')?.code;
	expect(limits).toMatch(/^const ImplicitPrivate: Long = 1;/m);
	expect(limits).toMatch(/^const ExplicitPrivate: Long = 2;/m);
	expect(limits).toMatch(/^export const PublicLimit: Long = 4;/m);
	expect(translated.modules.find((m) => m.name === 'Consumer')?.code).toContain(
		"import { PublicLimit } from './Limits.js'",
	);

	const restored = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(restored.diagnostics).toEqual([]);
	const vba = restored.modules.find((m) => m.name === 'Limits')?.code;
	expect(vba).toContain('Private Const ImplicitPrivate As Long = 1');
	expect(vba).toContain('Private Const ExplicitPrivate As Long = 2');
	expect(vba).toContain('Public Const PublicLimit As Long = 4');
});
