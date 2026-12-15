import { expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { closeness } from '../reverse/test-support/vba-compare';
import { translateModules } from './index';
import { translateAndRun } from './test-support/run';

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
	const consumer = translated.modules.find((m) => m.name === 'Consumer')?.code;
	expect(consumer).toContain("import * as Limits from './Limits.js'");
	expect(consumer).toContain('return Limits.PublicLimit;');

	const restored = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(restored.diagnostics).toEqual([]);
	const vba = restored.modules.find((m) => m.name === 'Limits')?.code;
	expect(vba).toContain('Private Const ImplicitPrivate As Long = 1');
	expect(vba).toContain('Private Const ExplicitPrivate As Long = 2');
	expect(vba).toContain('Public Const PublicLimit As Long = 4');
	expect(restored.modules.find((m) => m.name === 'Consumer')?.code).toContain(
		'ReadPublicLimit = Limits.PublicLimit',
	);
});

it('keeps mixed qualified and unqualified reads, calls and constant expressions distinct', async () => {
	const modules = [
		{
			kind: 'standard',
			name: 'Rates',
			source: `Option Explicit
Public Const Factor As Long = 2
Public Amount As Long

Public Sub Bump()
    Amount = Amount + 1
End Sub

Public Function Times(ByVal n As Long) As Long
    Times = n * Factor
End Function`,
		},
		{
			kind: 'standard',
			name: 'Report',
			source: `Option Explicit
Private Const Extra As Long = Rates.Factor + Factor
Public Sub Main()
    Rates.Bump
    Bump
    Debug.Print (Rates.Times(Extra) & "," & Times(Amount) & "," & Rates.Amount)
End Sub`,
		},
	] as const;
	const { printed, error, result } = await translateAndRun(modules, 'Report', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed).toEqual(['8,4,2']);
	const report = result.modules[1]!.code;
	expect(report).toContain('Rates.Bump();');
	expect(report).toContain('Rates.Factor + Factor');
	const restored = reverseModules(
		result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(restored.diagnostics, report).toEqual([]);
	const back = restored.modules.find((m) => m.name === 'Report')!.code;
	expect(closeness(modules[1].source, back), back).toBe('equivalent');
	expect(await runVba(restored.modules, 'Main')).toEqual({ lines: printed, error: null });
});
