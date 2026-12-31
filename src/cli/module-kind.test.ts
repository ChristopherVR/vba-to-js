// The modules of sheets and workbooks as the editor exports them, from the files to a run.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import { moduleKinds } from './module-kind';
import { runCli } from './run';

const dir = mkdtempSync(join(tmpdir(), 'vba-to-js-document-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A .cls file as Excel exports it. */
const exported = (name: string, own: boolean, exposed: boolean, code: string, extra = ''): string =>
	`VERSION 1.0 CLASS
BEGIN
  MultiUse = -1  'True
END
Attribute VB_Name = "${name}"
${extra}Attribute VB_GlobalNameSpace = False
Attribute VB_Creatable = False
Attribute VB_PredeclaredId = ${own ? 'True' : 'False'}
Attribute VB_Exposed = ${exposed ? 'True' : 'False'}
${code}`.replaceAll('\n', '\r\n');

const kinds = (...files: [name: string, source: string][]) =>
	moduleKinds(files.map(([file, source]) => ({ path: file, name: file.split('.')[0] ?? '', source })));

it('tells the module of a sheet from a class', () => {
	const code = 'Public N As Long\n';
	expect(
		kinds(
			['Sheet1.cls', exported('Sheet1', true, true, code)],
			['ThisWorkbook.cls', exported('ThisWorkbook', true, true, code)],
			['Hidden.cls', exported('Hidden', false, false, code)],
			['Shared.cls', exported('Shared', false, true, code)],
			['Single.cls', exported('Single', true, false, code)],
			['Base.cls', exported('Base', false, false, code, 'Attribute VB_Base = "0{00020820}"\n')],
			['Dialog.frm', 'VERSION 5.00\n'],
			['M.bas', "Attribute VB_Name = \"M\"\n' Makes a new Sheet1\nDim s: s = \"new ThisWorkbook\"\n"],
		),
	).toEqual(['document', 'document', 'class', 'class', 'class', 'document', 'form', 'standard']);
});

it('leaves a class that is made, or does what only a class can, a class', () => {
	expect(
		kinds(
			['Point.cls', exported('Point', true, true, 'Function Make() As Point\nSet Make = New Point\n')],
			['Log.cls', exported('Log', true, true, 'Private Sub Class_Initialize()\nEnd Sub\n')],
			['IShape.cls', exported('IShape', true, true, 'Public Sub Draw()\nEnd Sub\n')],
			['Square.cls', exported('Square', true, true, 'Implements IShape\n')],
		),
	).toEqual(['class', 'class', 'class', 'class']);
});

const SHEET = exported(
	'Sheet1',
	true,
	true,
	`Option Explicit
Private Sub Worksheet_Change(ByVal Target As Range)
    Me.Range("A1").Value = Target.Value & "!"
    Reset
End Sub
Public Sub Reset()
    Debug.Print Me.Name
End Sub
`,
);
const BOOK = `Attribute VB_Name = "M"
Option Explicit
Public Sub Main()
    Sheet1.Range("B1").Value = 5
    Sheet1.Reset
End Sub
`.replaceAll('\n', '\r\n');

async function run(...argv: string[]): Promise<{ code: number; err: string }> {
	let err = '';
	const code = await runCli(argv, { stdout: () => undefined, stderr: (t) => (err += t) });
	return { code, err };
}

it('compiles a sheet module that uses its sheet, and runs it', async () => {
	writeFileSync(join(dir, 'Sheet1.cls'), SHEET);
	writeFileSync(join(dir, 'M.bas'), BOOK);
	const files = [join(dir, 'Sheet1.cls'), join(dir, 'M.bas')];
	expect(await run('compile', ...files, '--out', dir)).toEqual({ code: 0, err: '' });
	const mod = await import(pathToFileURL(join(dir, 'program.js')).href);
	const { hostClass, vObj, vStr, toStr } = mod;
	const log: string[] = [];
	const cell = (address: string) =>
		hostClass({
			name: 'Range',
			members: {
				Value: {
					get: () => vStr('typed'),
					let: (_: unknown, __: unknown, v: unknown) => void log.push(`${address}=${toStr(v)}`),
				},
			},
		})(null);
	const sheet = hostClass({
		name: 'Worksheet',
		members: {
			Name: { get: () => vStr('Data') },
			Range: { get: (_: unknown, [a]: unknown[]) => vObj(cell(toStr(a))) },
		},
	})(null);
	const program = mod.createProgram({
		documentObjects: { Sheet1: sheet },
		session: { debug: { print: (line: string) => void log.push(line) } },
	});
	expect((await program.run('M.Main')).error).toBeFalsy();
	expect((await program.run('Sheet1.Worksheet_Change', [vObj(cell('C1'))])).error).toBeFalsy();
	expect(log).toEqual(['B1=5', 'Data', 'A1=typed!', 'Data']);
});

it('translates it with handlers a host can import, and back to the same VBA', async () => {
	const sheet = join(dir, 'Sheet1.cls');
	expect(await run('translate', sheet, '--out', join(dir, 'ts'))).toEqual({ code: 0, err: '' });
	const ts = readFileSync(join(dir, 'ts', 'Sheet1.ts'), 'utf8');
	expect(ts).toContain('export { Worksheet_Change };');
	expect(ts).not.toContain('notTranslated');
	const back = await run('reverse', join(dir, 'ts', 'Sheet1.ts'), '--out', join(dir, 'vba'));
	expect(back).toEqual({ code: 0, err: '' });
	const vba = readFileSync(join(dir, 'vba', 'Sheet1.cls'), 'latin1');
	expect(vba.replaceAll('\r\n', '\n').trimEnd()).toBe(SHEET.replaceAll('\r\n', '\n').trimEnd());
});
