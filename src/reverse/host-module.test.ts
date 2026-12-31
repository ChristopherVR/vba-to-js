// A VBA project may have a module called Host, whose file is the one the host object usually has:
// the host object then comes from `./vba-host`, and the project translates, runs and comes back.
import { describe, expect, it } from 'vitest';
import { runVba } from '../compile/test-support/run-vba';
import { translateModules } from '../translate/index';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';

const MAIN = `Public Sub Main()
    Dim h As New Host
    h.Hits = 2
    Debug.Print h.Hit(3)
    Debug.Print Application.Name
End Sub
`;
const CLASS = `Public Hits As Long

Public Function Hit(ByVal n As Long) As Long
    Hits = Hits + n
    Hit = Hits
End Function
`;
const STANDARD = `Public Count As Long

Public Function Twice(ByVal n As Long) As Long
    Count = Count + 1
    Twice = n * 2
End Function

Public Function AppName() As String
    AppName = Application.Name
End Function
`;
const back = (modules: readonly { fileName: string; code: string }[]) =>
	reverseModules(modules.map((m) => ({ fileName: m.fileName, source: m.code })));

describe('a module called Host', () => {
	const host = { Application: { Name: 'Excel' } };
	it.each(['Host', 'host', 'HOST'])('is translated as a class (%s)', async (name) => {
		const modules = [
			{ name: 'M', kind: 'standard' as const, source: MAIN },
			{ name, kind: 'class' as const, source: CLASS },
		];
		const run = await translateAndRun(modules, 'M', 'Main', host);
		expect(run.error).toBeNull();
		expect(run.printed.map((l) => l.trim())).toEqual(['5', 'Excel']);
		expect(run.result.diagnostics.map((d) => d.severity)).toEqual(['info']);
		const returned = back(run.result.modules);
		expect(returned.diagnostics).toEqual([]);
		const code = returned.modules.map((m) => m.code).join('\n');
		expect(code).toMatch(/New host/i);
		expect(code).toContain('Debug.Print Application.Name');
	});

	it.each(['Host', 'host'])('is translated as a standard module (%s)', async (name) => {
		const main = `Public Sub Main()
    Debug.Print ${name}.Twice(4); Twice(5); ${name}.Count
    ${name}.Count = 7
    Debug.Print Count; AppName(); ${name}.AppName
End Sub
`;
		const modules = [
			{ name: 'M', kind: 'standard' as const, source: main },
			{ name, kind: 'standard' as const, source: STANDARD },
		];
		const run = await translateAndRun(modules, 'M', 'Main', host);
		expect(run.error).toBeNull();
		expect(run.printed).toEqual([' 8  10  2 ', ' 7 ExcelExcel']);
		const returned = back(run.result.modules);
		expect(returned.diagnostics).toEqual([]);
		const again = await runVba(
			returned.modules.map((m) => ({
				name: m.name,
				kind: 'standard' as const,
				source: m.code.replace(/Application\.Name/g, '"Excel"'),
			})),
			'M.Main',
			{},
		);
		expect(again.diagnostics).toEqual([]);
		expect(again.output).toEqual(run.printed);
	});

	it('leaves the file of the host object as it is in any other project', () => {
		const code = (options = {}) =>
			translateModules([{ name: 'M', kind: 'standard', source: MAIN }], options).modules[0]?.code;
		expect(code()).toContain("import { host } from './host.js';");
	});

	it('is refused when it would overwrite the host file the caller chose', () => {
		const result = translateModules(
			[{ name: 'Host', kind: 'standard', source: STANDARD }],
			{ hostImport: './host.js' },
		);
		expect(result.modules).toEqual([]);
		expect(result.diagnostics.map((d) => d.code)).toEqual(['name']);
	});

	it('is the host object still when host.ts is hand-written', () => {
		const result = reverseModules([
			{ fileName: 'host.ts', source: 'export const host: any = {};\n' },
			{
				fileName: 'M.ts',
				source: `import { host } from './host';
import { Debug } from 'vba-to-js/helpers';
export function Main() {
	Debug.Print(host.Application.Name);
}
`,
			},
		]);
		expect(result.modules.find((m) => m.name === 'M')?.code).toContain(
			'Debug.Print Application.Name',
		);
	});
});
