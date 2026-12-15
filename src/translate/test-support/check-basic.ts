import { expect } from 'vitest';
import { printed as compiledOutput } from '../../compile/test-support/run-vba';
import { reverseModules } from '../../reverse/index';
import { runVba } from '../../reverse/test-support/execute';
import { translateAndRun } from './run';

const office = {
	name: 'Office',
	kind: 'standard',
	source: `Option Explicit
Public Function Composed() As Long
    Composed = RGB(1, 2, 3)
End Function
Public Function TextProbe() As String
    TextProbe = InStr("AB", "a") & Replace("aB", "b", "X") & StrComp("A", "a", 0)
End Function
Public Function DateProbe() As Date
    DateProbe = DateSerial(24, 2, 29)
End Function`,
} as const;

export async function checkBasic(source: string, lines: string[], vbaOnly: boolean) {
	const modules = [{ name: 'Plain', kind: 'standard', basic: true, source }, office] as const;
	const expected = { lines, error: null };
	expect(
		await runVba(
			modules.map((m) => ({ ...m, fileName: m.name + '.bas', code: m.source, diagnostics: [] })),
			'Main',
		),
	).toEqual(expected);
	expect(await compiledOutput(modules)).toEqual(lines);
	const run = await translateAndRun(modules, 'Plain', 'Main');
	expect(run.result.diagnostics, run.result.modules[0]?.code).toEqual([]);
	expect({ error: run.error, lines: run.printed }, run.result.modules[0]?.code).toEqual(expected);
	const back = reverseModules(
		run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
		{ vbaOnly },
	);
	expect(back.diagnostics).toEqual([]);
	const code = back.modules.map((m) => m.code).join('\n');
	expect(await runVba(back.modules, 'Main'), code).toEqual(expected);
	expect(await compiledOutput(back.modules.map((m) => ({ ...m, source: m.code })))).toEqual(lines);
	return code;
}
