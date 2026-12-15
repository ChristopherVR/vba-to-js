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
	const source = restored.modules[0]!.code;
	expect(source).toContain('Private Sub Report(ByVal label As String)');
	expect(source).toContain('Dim total As Long');
	expect(source).toContain('Const Base As Long = 2');
	expect(source).toContain('Store.total = 5');
	expect(source).toContain('Store.label');
	expect(source).toContain('Store.Base');
	expect(outcome.error).toBeNull();
	expect(outcome.lines.map((line) => line.trim())).toEqual(expected.map((line) => line.trim()));
});

it('ignores stale alias hints after a local is renamed or a conflict is introduced', () => {
	const file = translateModules(modules).modules[0]!;
	for (const source of [
		file.code
			.replaceAll(/\btotalLocal2\b/g, 'newLocal')
			.replace('@vba:shadow:newLocal:', '@vba:shadow:totalLocal2:'),
		file.code.replace('const totalLocal2', 'let total: Long = 0;\n const totalLocal2'),
	]) {
		const back = reverseModules([{ fileName: file.fileName, source }]).modules[0]!;
		expect(back.code).not.toContain('Store.total = 5');
		expect(back.code).toContain(
			source.includes('newLocal') ? 'Dim newLocal As Long' : 'Dim totalLocal2 As Long',
		);
	}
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
