// What Office macros have around their code: modules of sheets and workbooks, events of
// applications, and types of libraries.
import { expect, it } from 'vitest';
import type { VbaModuleInput } from '../front/project';
import { translateModules } from '../translate/index';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const module = (
	name: string,
	kind: NonNullable<VbaModuleInput['kind']>,
	...lines: string[]
): VbaModuleInput => ({ name, kind, source: `${lines.join('\n')}\n` });

/** The project as TypeScript and as VBA again, by module name. */
function around(...modules: VbaModuleInput[]) {
	const { modules: ts, diagnostics } = translateModules(modules, { sourceMap: false });
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const back = reverseModules(ts.map((m) => ({ fileName: m.fileName, source: m.code })));
	expect(back.diagnostics).toEqual([]);
	return {
		ts: Object.fromEntries(ts.map((m) => [m.name, m.code])),
		back,
		vba: Object.fromEntries(back.modules.map((m) => [m.name, m.code.replace(/\r/g, '')])),
	};
}

const BELL = module(
	'Bell',
	'class',
	'Public Event Rung(ByVal n As Long, Cancel As Boolean)',
	'Public Sub Ring(ByVal n As Long)',
	'    Dim c As Boolean',
	'    RaiseEvent Rung(n, c)',
	'    Debug.Print "cancel"; c',
	'End Sub',
);
const BOOK = module(
	'ThisWorkbook',
	'document',
	'Private WithEvents mBell As Bell',
	'Public WithEvents Other As Bell',
	'Private Sub mBell_Rung(ByVal n As Long, Cancel As Boolean)',
	'    Cancel = n > 2',
	'End Sub',
	'Private Sub Other_Rung(ByVal n As Long, Cancel As Boolean)',
	'    Debug.Print "other"; n',
	'End Sub',
	'Public Sub Start()',
	'    Set mBell = New Bell',
	'    mBell.Ring 2',
	'    mBell.Ring 3',
	'End Sub',
);
const RINGS = module(
	'M',
	'standard',
	'Sub Main()',
	'    ThisWorkbook.Start',
	'    Set ThisWorkbook.Other = New Bell',
	'    ThisWorkbook.Other.Ring 1',
	'End Sub',
);

it('handles the events of a WithEvents variable of a document module', async () => {
	const printed = ['cancelFalse', 'cancelTrue', 'other 1 ', 'cancelFalse'];
	const run = await translateAndRun([BELL, BOOK, RINGS], 'M', 'Main');
	expect(run.error).toBeNull();
	expect(run.printed).toEqual(printed);
	const { back, ts, vba } = around(BELL, BOOK, RINGS);
	// The variable's own events reach their handlers without an export.
	expect(ts.ThisWorkbook).not.toContain('export {');
	expect(vba.ThisWorkbook).toContain('Private WithEvents mBell As Bell');
	expect(vba.ThisWorkbook).toContain('Public WithEvents Other As Bell');
	expect(vba.M).toContain('Set ThisWorkbook.Other = New Bell');
	expect(back.modules.map((m) => m.kind)).toEqual(['class', 'document', 'standard']);
});

it('writes a sheet module back as one, with Me', () => {
	const { back, vba } = around(
		module(
			'Sheet1',
			'document',
			'Public Total As Long',
			'Private Sub Worksheet_Activate()',
			'    Me.Range("A1").Value = 1',
			'    Range("B1").Value = Me.Name',
			'    Me.Refresh',
			'End Sub',
			'Public Sub Refresh()',
			'    Total = Total + 1',
			'End Sub',
		),
		module('M', 'standard', 'Sub Main()', '    Sheet1.Total = Sheet1.Total + 3', 'End Sub'),
	);
	expect(back.modules[0]).toMatchObject({ kind: 'document', fileName: 'Sheet1.cls' });
	expect(vba.Sheet1).toMatch(/^VERSION 1\.0 CLASS\n/);
	expect(vba.Sheet1).toContain('Attribute VB_PredeclaredId = True');
	expect(vba.Sheet1).toContain('    Me.Range("A1").Value = 1\n');
	expect(vba.Sheet1).toContain('    Range("B1").Value = Me.Name\n    Me.Refresh\n');
	expect(vba.M).toContain('Sheet1.Total = Sheet1.Total + 3');
});

it('keeps how the events of an application pass their parameters', () => {
	const { ts, vba } = around(
		module(
			'ThisWorkbook',
			'document',
			'Private Sub Workbook_BeforeClose(Cancel As Boolean)',
			'    Debug.Print "bye"',
			'End Sub',
			'Private Sub Workbook_BeforeSave(ByVal SaveAsUI As Boolean, Cancel As Boolean)',
			'    Cancel = True',
			'End Sub',
		),
		module(
			'K',
			'class',
			'Public Event Changed(Name As String, Values() As Long)',
			'Private WithEvents mApp As Excel.Application',
			'Private Sub mApp_WorkbookBeforeClose(ByVal Wb As Excel.Workbook, Cancel As Boolean)',
			'End Sub',
		),
	);
	expect(ts.ThisWorkbook).toContain('Workbook_BeforeClose(Cancel: ByRef<boolean>)');
	expect(ts.ThisWorkbook).toContain('export { Workbook_BeforeClose, Workbook_BeforeSave };');
	expect(vba.ThisWorkbook).toContain('Private Sub Workbook_BeforeClose(ByRef Cancel As Boolean)');
	expect(vba.ThisWorkbook).toContain('(ByVal SaveAsUI As Boolean, ByRef Cancel As Boolean)');
	expect(vba.K).toMatch(/Event Changed\((ByRef )?Name As String, (ByRef )?Values\(\) As Long\)/);
	expect(vba.K).toContain('Private WithEvents mApp As Excel.Application');
	expect(vba.K).toContain('(ByVal Wb As Excel.Workbook, ByRef Cancel As Boolean)');
});

it('keeps the library of a type and of New', () => {
	const { ts, vba } = around(
		module(
			'M',
			'standard',
			'Function Rows(ByVal rs As DAO.Recordset) As ADODB.Recordset',
			'    Dim cn As New ADODB.Connection',
			'    Dim answer As VbMsgBoxResult',
			'    cn.Open "x"',
			'    answer = MsgBox("?", vbYesNo)',
			'    If answer = vbYes Then Set Rows = New ADODB.Recordset',
			'End Function',
		),
	);
	expect(ts.M).toContain("type DAO_Recordset = VbObject<'DAO.Recordset'>;");
	expect(ts.M).toContain("newObject('ADODB.Recordset')");
	for (const line of [
		'(ByVal rs As DAO.Recordset) As ADODB.Recordset',
		'Dim cn As New ADODB.Connection',
		'Dim answer As VbMsgBoxResult',
		'Set Rows = New ADODB.Recordset',
	])
		expect(vba.M).toContain(line);
});

it('lets other modules use a Public Enum of a class', async () => {
	const modules = [
		module(
			'K',
			'class',
			'Public Enum KMode',
			'    kmA = 3',
			'    kmB = 5',
			'End Enum',
			'Public Function Mode() As KMode',
			'    Mode = kmB',
			'End Function',
		),
		module(
			'M',
			'standard',
			'Sub Main()',
			'    Dim k As New K, m As KMode',
			'    m = k.Mode',
			'    Debug.Print m; KMode.kmA; kmB',
			'End Sub',
		),
	];
	const run = await translateAndRun(modules, 'M', 'Main');
	expect(run.error).toBeNull();
	expect(run.printed).toEqual([' 5  3  5 ']);
	const { back, vba } = around(...modules);
	expect(vba.K).toContain('Public Enum KMode');
	expect((await runVba(back.modules, 'Main')).lines).toEqual([' 5  3  5 ']);
});

it('keeps the attributes of a variable after it', () => {
	const { vba } = around(
		module(
			'K',
			'class',
			'Public N As Long',
			'Attribute N.VB_VarDescription = "How many"',
			'Public WithEvents App As Application',
			'Attribute App.VB_VarHelpID = -1',
		),
	);
	expect(vba.K).toMatch(/Public N As Long\nAttribute N\.VB_VarDescription = "How many"\n/);
	expect(vba.K).toMatch(/WithEvents App As Application\nAttribute App\.VB_VarHelpID = -1\n/);
});

it('keeps the brackets of what the application evaluates', () => {
	const lines = [
		'Option Explicit',
		'Public Sub Main()',
		'    Dim ws As Worksheet',
		'    Dim o As Object',
		'    Dim p As Spot',
		'    [A1] = 5',
		'    [A3].Value = [SUM(A1:A2)] + [TaxPct]',
		'    ws.[B1] = ws.[Rate 2]',
		'    With Worksheets(1)',
		'        .[A2] = .[TaxPct]',
		'    End With',
		'    Set o = [A1:B2]',
		'    o.[C1] = o.[C2]',
		'    Set o = p',
		'    o.X1 = p.X1',
		'End Sub',
	];
	const { ts, vba } = around(
		module('M', 'standard', ...lines),
		module('Spot', 'class', 'Public X1 As Long'),
	);
	expect(ts.M).toContain("host['A1'] = ");
	expect(ts.M).toContain("host['SUM(A1:A2)']");
	expect(vba.M).toContain(lines.join('\n'));
});

it('reads a cell written without brackets by an earlier version', () => {
	const source = `'@vba:module:M:standard:-:-';
import { host } from './host.js';
export function Main() {
	host.D1 = host.Rate;
}
`;
	const back = reverseModules([{ fileName: 'M.ts', source }]);
	expect(back.modules[0]?.code).toContain('    [D1] = Rate');
});
