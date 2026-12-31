import { expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';

const doc = {
	name: 'Doc',
	kind: 'class' as const,
	source: `Public Title As String
Public Property Get Text() As String
Attribute Text.VB_UserMemId = 0
    Text = "default"
End Property
Public Property Let Text(ByVal nextText As String)
    Title = nextText
End Property`,
};
const legacy = {
	name: 'Legacy',
	kind: 'standard' as const,
	source: `Function LegacyValue(ByVal item As Doc)
    LegacyValue = item
End Function`,
};

async function check(source: string, lines: string[], vbaOnly = false) {
	const modules = [{ name: 'M', kind: 'standard' as const, source, basic: true }, doc, legacy];
	const original = await runVba(
		modules.map((m) => ({ ...m, fileName: m.name, code: m.source, diagnostics: [] })),
		'Main',
		true,
	);
	expect(original).toEqual({ lines, error: null });
	const run = await translateAndRun(modules, 'M', 'Main');
	expect(run.result.diagnostics).toEqual([]);
	expect({ lines: run.printed, error: run.error }, run.result.modules[0]?.code).toEqual(original);
	const back = reverseModules(
		run.result.modules.map(({ fileName, code }) => ({ fileName, source: code })),
		{ vbaOnly },
	);
	expect(back.diagnostics).toEqual([]);
	const main = back.modules.find((m) => m.name === 'M')!;
	expect(!!main.basic).toBe(!vbaOnly);
	expect(back.modules.find((m) => m.name === 'Legacy')?.basic).toBeUndefined();
	expect(await runVba(back.modules, 'Main', true), main.code).toEqual(original);
	return main.code;
}

it.each([false, true])(
	'retains mixed Basic and VBA assignment semantics (VBA only: %s)',
	async (vbaOnly) => {
		const code = await check(
			`Option VBASupport 0
Option Compatible
Option Explicit
Dim current As Object
Function Forward(ByVal d As Doc)
    Forward = d
End Function
Sub Fill(ByRef item As Object, ByVal d As Doc)
    item = Forward(d)
End Sub
Sub Main()
    Dim d As New Doc, v As Variant, old As Variant
    Fill current, d
    Let current = "updated"
    v = current
    Let old = v
    Debug.Print v.Title
    Debug.Print old
    Debug.Print LegacyValue(d)
    v = Nothing
    Debug.Print v Is Nothing
End Sub`,
			['updated', 'default', 'default', 'True'],
			vbaOnly,
		);
		expect(code).toContain(vbaOnly ? 'Set item = Forward(d)' : 'item = Forward(d)');
		expect(code).toContain('Let old = v');
		if (!vbaOnly) expect(code).toContain('Option VBASupport 0\r\nOption Compatible');
	},
);

it.each([false, true])(
	'assigns Basic references in records, typed arrays and Variant-held arrays (VBA only: %s)',
	async (vbaOnly) => {
		await check(
			`Private Type Pair
    Ref As Object
    Other As Variant
End Type
Sub Main()
    Dim p As Pair, a(0) As Object, b(0) As Variant, d As New Doc, v As Variant
    d.Title = "report"
    p.Ref = d
    p.Other = p.Ref
    a(0) = p.Other
    b(0) = a(0)
    v = Array(1)
    v(0) = b(0)
    Let b(0) = d
    Debug.Print v(0).Title
    Debug.Print b(0)
End Sub`,
			['report', 'default'],
			vbaOnly,
		);
	},
);

it.each([false, true])(
	'resolves implicit Basic variables and copies a Variant array (VBA only: %s)',
	async (vbaOnly) => {
		await check(
			`Sub Main()
    Dim d As New Doc
    d.Title = "report"
    original = Array("before")
    tmp = original
    tmp(0) = d
    Debug.Print tmp(0).Title
    Debug.Print original(0)
End Sub`,
			['report', 'before'],
			vbaOnly,
		);
	},
);

it('raises 424 on a scalar assigned to an object variable', async () => {
	await check(
		`Sub Main()
    On Error Resume Next
    Dim x As Object
    x = 3
    Debug.Print CStr(Err.Number)
End Sub`,
		['424'],
	);
});

it('uses an existing native host property ahead of an implicit Basic local without creating new host fields', async () => {
	const host = { ThisComponent: { Title: 'Report', Value: 'default' }, Caption: '', Link: null };
	const run = await translateAndRun(
		[
			{
				name: 'M',
				kind: 'standard',
				basic: true,
				source: `Sub Main()
    tmp = ThisComponent
    link = tmp
    caption = tmp.Title
    Debug.Print Caption
    Let tmp = ThisComponent
    Debug.Print tmp
End Sub`,
			},
		],
		'M',
		'Main',
		host,
	);
	expect(run.result.diagnostics).toEqual([]);
	expect(run.error, run.result.modules[0]?.code).toBeNull();
	expect(run.printed).toEqual(['Report', 'default']);
	expect(host.Caption).toBe('Report');
	expect(host.Link).toBe(host.ThisComponent);
	expect(host).not.toHaveProperty('tmp');
});

it('preserves variant object or scalar values on a VBA-only export with a single evaluation', async () => {
	await check(
		`Function Echo(ByVal v As Variant) As Variant
    Debug.Print "once"
    Echo = v
End Function
Sub Main()
    Dim d As New Doc, v As Variant
    d.Title = "report"
    v = Echo(d)
    Debug.Print v.Title
    v = Echo("ok")
    Debug.Print v
End Sub`,
		['once', 'report', 'once', 'ok'],
		true,
	);
});
