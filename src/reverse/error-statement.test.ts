import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const modules = [
	{
		name: 'Errors',
		kind: 'standard',
		source: `Option Explicit
Public Sub Main()
    Dim n As Long
    n = 11
    On Error Resume Next
    Error n
    Debug.Print Err.Description
    Err.Clear
    Err.Raise 9, , "explicit description"
    Debug.Print Err.Description
End Sub
`,
	},
] as const;

it('round-trips Error and an explicit Err.Raise as distinct statements', async () => {
	const translated = translateModules(modules);
	expect(translated.diagnostics).toEqual([]);
	const restored = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(restored.modules[0]?.code).toMatch(/^\s*Error n$/m);
	expect(restored.modules[0]?.code).toMatch(/^\s*Err\.Raise 9, , "explicit description"$/m);
	const { printed, error } = await translateAndRun(modules, 'Errors', 'Main');
	expect(error).toBeNull();
	expect(printed).toEqual(['Division by zero', 'explicit description']);
	expect(await runVba(restored.modules, 'Main')).toEqual({ lines: printed, error: null });
});
