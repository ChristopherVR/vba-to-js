import { expect, it } from 'vitest';
import { printed as compiledOutput } from '../compile/test-support/run-vba';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';

const office = {
	name: 'Office',
	kind: 'standard',
	source: `Option Explicit
Public Function Composed() As Long
    Composed = RGB(1, 2, 3)
End Function`,
} as const;

async function check(source: string, lines: string[], vbaOnly: boolean) {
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

it.each([false, true])(
	'isolates Basic color order and qualified VBA calls (VBA only: %s)',
	async (vbaOnly) => {
		const code = await check(
			`Option VBASupport 0
Option Explicit
Public Sub Main()
    Dim packed As Long
    packed = RGB(Blue:=3, Red:=1, Green:=2)
    Debug.Print packed & ":" & Office.Composed() & ":" & RGB(1, 2, 3)
    Debug.Print VBA.RGB(1, 2, 3) & ":" & VBA.Information.RGB(1, 2, 3)
    Debug.Print Red(ColorNumber:=packed) & ":" & Green(Color:=packed) & ":" & Blue(Color:=packed)
    Debug.Print TypeName(Red(1)) & ":" & TypeName(RGB(1, 2, 3))
    Debug.Print Red(-1) & ":" & Green(-1) & ":" & Blue(-1)
End Sub`,
			['66051:197121:66051', '197121:197121', '1:2:3', 'Integer:Long', '255:255:255'],
			vbaOnly,
		);
		if (!vbaOnly) {
			expect(code).toContain('VBA.RGB(1, 2, 3)');
			expect(code).toContain('VBA.Information.RGB(1, 2, 3)');
			expect(code).toContain('RGB(Blue:=3, Red:=1, Green:=2)');
		}
	},
);

it.each([false, true])(
	'reports invalid Basic channels without changing VBA saturation (VBA only: %s)',
	async (vbaOnly) => {
		await check(
			`Option VBASupport 0
Option Explicit
Sub Main()
    Dim packed As Long
    On Error Resume Next
    packed = RGB(300,1,2)
    Debug.Print CStr(Err.Number)
    Debug.Print CStr(VBA.RGB(300,1,2))
End Sub`,
			['5', '131583'],
			vbaOnly,
		);
	},
);

it('leaves project declarations ahead of the Basic library', async () => {
	await check(
		`Option VBASupport 0
Private Function RGB(r,g,b) As Long
    RGB = 42
End Function
Public Sub Main()
    Dim Red As Long
    Red = 5
    Debug.Print CStr(Red + RGB(1,2,3))
End Sub`,
		['47'],
		false,
	);
});
