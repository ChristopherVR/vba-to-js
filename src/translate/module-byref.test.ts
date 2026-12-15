import { expect, it } from 'vitest';
import { printed as compiledOutput } from '../compile/test-support/run-vba';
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

it('passes qualified module variables by reference and parenthesized arguments by value', async () => {
	const modules = [
		{
			kind: 'standard',
			name: 'State',
			source: `Option Explicit
Public counter As Long
Public other As Long
Public items(2) As Long
Public Sub SetItems(ByRef v() As Long)
    v(1) = v(1) + 5
End Sub
Public Sub Bump(ByRef n As Long)
    n = n + 1
End Sub
Public Sub Local()
    Dim counter As Long
    counter = 42
    Bump State.counter
    Debug.Print (counter & ":" & State.counter)
End Sub`,
		},
		{
			kind: 'standard',
			name: 'Report',
			source: `Option Explicit
Public Sub Main()
    State.counter = 1
    State.Bump State.counter
    Debug.Print CStr(State.counter)
    State.Bump counter
    Debug.Print CStr(State.counter)
    State.Bump (State.counter)
    Debug.Print CStr(State.counter)
    State.Local
    State.Bump State.other
    Debug.Print CStr(State.other)
    State.Bump State.items(1)
    Debug.Print CStr(State.items(1))
    State.SetItems State.items
    Debug.Print CStr(State.items(1))
    State.SetItems State.items()
    Debug.Print CStr(State.items(1))
End Sub`,
		},
	] as const;
	// Excel reports 2, 3, 3 for the three calls. The fourth uses a shadowed
	// same-module field. The final variable needs a setter solely for ByRef.
	const expected = ['2', '3', '3', '42:4', '1', '1', '6', '11'];
	expect(
		await runVba(
			modules.map((m) => ({ ...m, code: m.source, fileName: m.name + '.bas', diagnostics: [] })),
			'Main',
		),
	).toEqual({ lines: expected, error: null });
	expect(await compiledOutput(modules)).toEqual(expected);
	const { error, printed, result } = await translateAndRun(modules, 'Report', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error, result.modules[1]?.code).toBeNull();
	expect(printed).toEqual(expected);
	expect(result.modules[1]?.code).toContain('refTo(() => State.counter, State.let_counter)');
	expect(result.modules[0]?.code).toContain('v[1]! + 5');
	const translated = translateModules(modules);
	const back = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(back.diagnostics).toEqual([]);
	const report = back.modules.find((m) => m.name === 'Report')!.code;
	expect(report).toContain('State.Bump State.counter');
	expect(report).toContain('State.Bump (State.counter)');
	expect(await runVba(back.modules, 'Main')).toEqual({ lines: expected, error: null });
});
