import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

it('restores both declared-length operators and their original operands', async () => {
	const source = `Option Explicit
Public Sub Main()
    Dim value As Long, boxed As Variant
    value = 40000
    boxed = value
    Debug.Print CStr(Len(value)) & ":" & CStr(VBA.LenB(value)) & ":" & CStr(Len(boxed))
End Sub`;
	const modules = [{ name: 'Widths', kind: 'standard', source }] as const;
	const translated = translateModules(modules);
	expect(translated.diagnostics).toEqual([]);
	const reversed = reverseModules(
		translated.modules.map(({ fileName, code }) => ({ fileName, source: code })),
	);
	expect(reversed.diagnostics).toEqual([]);
	expect(reversed.modules[0]?.code).toContain('Len(value)');
	expect(reversed.modules[0]?.code).toContain('VBA.LenB(value)');
	expect(reversed.modules[0]?.code).toContain('Len(boxed)');
	expect(await runVba(reversed.modules, 'Main')).toEqual({ lines: ['4:4:5'], error: null });
});

it('preserves the selected Strings qualifier when a local hides the VBA root', async () => {
	const source = `Option Explicit
Private Function NestedWidth(ByVal value As Long) As Long
    NestedWidth = VBA.Strings.LenB(value)
End Function
Public Sub Main()
    Dim VBA As Variant, value As Long
    value = 40000
    Debug.Print CStr(Strings.Len(value)) & ":" & CStr(NestedWidth(value))
End Sub`;
	const modules = [{ name: 'Widths', kind: 'standard', source }] as const;
	const translated = translateModules(modules);
	expect(translated.diagnostics).toEqual([]);
	const reversed = reverseModules(
		translated.modules.map(({ fileName, code }) => ({ fileName, source: code })),
	);
	expect(reversed.diagnostics).toEqual([]);
	expect(reversed.modules[0]?.code).toContain('Strings.Len(value)');
	expect(reversed.modules[0]?.code).toContain('VBA.Strings.LenB(value)');
	expect(await runVba(reversed.modules, 'Main')).toEqual({ lines: ['4:4'], error: null });
});
