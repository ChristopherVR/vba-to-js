import { expect, it } from 'vitest';
import { translateAndRun } from '../translate/test-support/run';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const modules = [
	{
		name: 'Store',
		kind: 'standard',
		source: `Option Explicit
Private total As Long
Private label As String
Private Const Base As Long = 10

Private Sub Bump(ByRef n As Long)
    n = n + 1
End Sub

Private Sub Report(ByVal label As String)
    Dim total As Long, totalLocal As Long
    Const Base As Long = 2
    Store.Total = 5
    Bump total
    totalLocal = 7
    Debug.Print (total & ":" & Store.Total & ":" & totalLocal)
    Debug.Print (label & ":" & Store.Label)
    Debug.Print (Base & ":" & Store.Base)
End Sub

Public Sub Main()
    label = "module"
    Report "param"
    Debug.Print total
End Sub
`,
	},
] as const;

it('distinguishes module-qualified values from named locals, parameters and constants', async () => {
	const expected = ['1:5:7', 'param:module', '2:10', ' 5 '];
	const { result, printed, error } = await translateAndRun(modules, 'Store', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed.map((line) => line.trim())).toEqual(expected.map((line) => line.trim()));
	expect(result.modules[0]?.code).toMatch(/const totalLocal2 = ref<Long>/u);
	const translated = translateModules(modules);
	const restored = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	const outcome = await runVba(restored.modules, 'Main');
	expect(outcome.error).toBeNull();
	expect(outcome.lines.map((line) => line.trim())).toEqual(expected.map((line) => line.trim()));
});

it('does not capture an imported value whose name is also a generated local candidate', async () => {
	const inputs = [
		{
			name: 'State',
			kind: 'standard',
			source: `Option Explicit
Private counter As Long

Public Sub Main()
    Dim counter As Long
    State.counter = 3
    counter = 1
    Debug.Print (counter & ":" & State.counter & ":" & Limits.counterLocal)
End Sub
`,
		},
		{
			name: 'Limits',
			kind: 'standard',
			source: 'Public Const counterLocal As Long = 9\n',
		},
	] as const;
	const { result, printed, error } = await translateAndRun(inputs, 'State', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed).toEqual(['1:3:9']);
	expect(result.modules[0]?.code).toContain('import * as Limits');
	const translated = translateModules(inputs);
	const restored = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(await runVba(restored.modules, 'Main')).toEqual({ lines: ['1:3:9'], error: null });
});
