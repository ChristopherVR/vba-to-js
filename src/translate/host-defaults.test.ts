import { describe, expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { translateModules } from './index';
import { translateAndRun } from './test-support/run';

describe('host default-member assignments and named calls', () => {
	it('translates, executes, and round-trips indexed default-member stores on host objects', async () => {
		const source = `Option Explicit
Sub Main()
    Range("A1") = 42
    Cells(1, 2) = "hi"
    Sheet1.Cells(2, 3) = 99
    Worksheets("Data").Range("B2") = "ok"
End Sub
`;
		const cells = new Map<string, { Value: unknown }>();
		const cell = (key: string) => {
			let entry = cells.get(key);
			if (!entry) {
				entry = { Value: undefined };
				cells.set(key, entry);
			}
			return entry;
		};
		const host = {
			Range: (addr: string) => cell(`Range:${addr}`),
			Cells: (r: number, c: number) => cell(`Cells:${r},${c}`),
			Sheet1: {
				Cells: (r: number, c: number) => cell(`Sheet1:${r},${c}`),
			},
			Worksheets: (name: string) => ({
				Range: (addr: string) => cell(`${name}:${addr}`),
			}),
		};
		const run = await translateAndRun(
			[{ name: 'Module1', kind: 'standard', source }],
			'Module1',
			'Main',
			host,
		);
		expect(run.result.diagnostics).toEqual([]);
		expect(run.error).toBeNull();
		expect(Number(cells.get('Range:A1')?.Value)).toBe(42);
		expect(cells.get('Cells:1,2')?.Value).toBe('hi');
		expect(Number(cells.get('Sheet1:2,3')?.Value)).toBe(99);
		expect(cells.get('Data:B2')?.Value).toBe('ok');

		const back = reverseModules(
			run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
		);
		expect(back.diagnostics).toEqual([]);
		const vba = back.modules[0]?.code ?? '';
		expect(vba).toContain('Range("A1") = 42');
		expect(vba).toContain('Cells(1, 2) = "hi"');
		expect(vba).toContain('Sheet1.Cells(2, 3) = 99');
		expect(vba).toContain('Worksheets("Data").Range("B2") = "ok"');
	});

	it('translates and round-trips host late-bound calls with named arguments', () => {
		const source = `Option Explicit
Sub Main()
    Sheet1.Range("A1").Copy Destination:=Sheet1.Range("B1")
End Sub
`;
		const tr = translateModules([{ name: 'Module1', kind: 'standard', source }], {
			helpers: 'import',
			hostGlobals: ['Sheet1'],
		});
		expect(tr.diagnostics).toEqual([]);
		const code = tr.modules[0]?.code ?? '';
		expect(code).toContain('vbInvoke');
		expect(code).toContain("namedArg('Destination'");
		expect(code).not.toContain('notTranslated');

		const back = reverseModules(tr.modules.map((m) => ({ fileName: m.fileName, source: m.code })));
		expect(back.diagnostics).toEqual([]);
		expect(back.modules[0]?.code).toContain(
			'Sheet1.Range("A1").Copy Destination:=Sheet1.Range("B1")',
		);
	});
});
