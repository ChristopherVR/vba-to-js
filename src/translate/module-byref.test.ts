import { expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateModules } from './index';
import { translateAndRun } from './test-support/run';

const inputs = [
	{
		kind: 'standard',
		name: 'State',
		source: `Option Explicit
Public counter As Long
Public value As Long
Public Sub Bump(ByRef n As Long)
    n = n + 1
End Sub
Public Sub SelfBump()
    Bump counter
    Debug.Print CStr(counter)
End Sub`,
	},
	{
		kind: 'standard',
		name: 'Report',
		source: `Option Explicit
Private Sub Together(ByRef first As Long, ByRef second As Long)
    first = first + 2
    second = second + first
End Sub
Public Sub Main()
    Dim let_counter As Long
    let_counter = 3
    State.SelfBump
    State.Bump counter
    Together counter, counter
    Bump value
    Bump (State.value)
    Debug.Print (State.counter & ":" & State.value & ":" & let_counter)
End Sub`,
	},
] as const;

it('writes through same-module and imported ByRef arguments, including aliases', async () => {
	const expected = { lines: ['1', '8:1:3'], error: null };
	expect(
		await runVba(
			inputs.map((m) => ({ ...m, code: m.source, fileName: m.name + '.bas', diagnostics: [] })),
			'Main',
		),
	).toEqual(expected);
	const { error, printed, result } = await translateAndRun(inputs, 'Report', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error, result.modules[1]?.code).toBeNull();
	expect(printed).toEqual(expected.lines);
	expect(result.modules[1]?.code).toContain('refTo(() => counter, State.let_counter)');
	expect(result.modules[1]?.code).toContain('refTo(() => value, let_value)');
	const translated = translateModules(inputs);
	const restored = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(restored.diagnostics).toEqual([]);
	expect(await runVba(restored.modules, 'Main')).toEqual(expected);
});
