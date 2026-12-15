import { expect, it } from 'vitest';
import { printed as compiledOutput } from '../compile/test-support/run-vba';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';

const modules = [
	{
		kind: 'standard',
		name: 'State',
		source: `Option Explicit
Public items(2) As Long`,
	},
	{
		kind: 'class',
		name: 'Worker',
		source: `Option Explicit
Public Sub AddFive(ByRef data() As Long)
    data(1) = data(1) + 5
End Sub
Public Function Increase(ByRef data() As Long) As Long
    data(1) = data(1) + 1
    Increase = data(1)
End Function`,
	},
	{
		kind: 'standard',
		name: 'Report',
		source: `Option Explicit
Public Sub Main()
    Dim obj As Object, own(2) As Long
    Set obj = New Worker
    obj.AddFive State.items()
    obj.AddFive items()
    obj.AddFive (State.items)
    Debug.Print CStr(State.items(1))
    obj.AddFive own()
    obj.AddFive (own)
    Debug.Print CStr(own(1))
    Debug.Print CStr(obj.Increase((State.items)))
    Debug.Print CStr(State.items(1))
    Debug.Print CStr(obj.Increase(State.items()))
    Debug.Print CStr(State.items(1))
End Sub`,
	},
] as const;

it('keeps explicit argument copies through late-bound statements and function calls', async () => {
	const expected = { lines: ['10', '5', '11', '10', '11', '11'], error: null };
	expect(
		await runVba(
			modules.map((m) => ({
				...m,
				code: m.source,
				fileName: m.name + (m.kind === 'class' ? '.cls' : '.bas'),
				diagnostics: [],
			})),
			'Main',
		),
	).toEqual(expected);
	expect(await compiledOutput(modules)).toEqual(expected.lines);
	const { result, error, printed } = await translateAndRun(modules, 'Report', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect({ error, lines: printed }, result.modules[2]?.code).toEqual(expected);
	const back = reverseModules(
		result.modules.map(({ fileName, code }) => ({ fileName, source: code })),
	);
	expect(back.diagnostics).toEqual([]);
	const report = back.modules.find((m) => m.name === 'Report')!.code;
	expect(report).toContain('obj.AddFive (State.items)');
	expect(report).toContain('obj.AddFive (own)');
	expect(report).toContain('obj.Increase((State.items))');
	expect(await runVba(back.modules, 'Main'), report).toEqual(expected);
});
