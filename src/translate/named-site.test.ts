import { expect, it } from 'vitest';
import { printed as compiledOutput } from '../compile/test-support/run-vba';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';

it('retains written names and evaluates statically bound arguments in parameter order', async () => {
	const source = `Option Explicit
Function Trace(ByVal value As String) As String
    Debug.Print value
    Trace = value
End Function
Sub JoinParts(ByVal first As String, Optional ByVal middle As String = "-", Optional ByVal last As String = "!")
    Debug.Print first & middle & last
End Sub
Sub Add(ByRef amount As Long, Optional ByVal delta As Long = 1)
    amount = amount + delta
End Sub
Sub Main()
    Dim n As Long, items(1) As Long
    JoinParts last:=Trace("last"), first:=Trace("first")
    JoinParts "a", last:="b"
    Add delta:=3, amount:=n
    Add delta:=4, amount:=items(1)
    Debug.Print CStr(n) & ":" & CStr(items(1))
    Debug.Print Replace(Count:=1, Find:=Trace("."), Expression:=Trace("a.b.c"), Replace:="-")
End Sub`;
	const m = { name: 'M', kind: 'standard' as const, source };
	const original = await runVba(
		[{ ...m, code: source, fileName: 'M.bas', diagnostics: [] }],
		'Main',
	);
	expect(original).toEqual({
		lines: ['first', 'last', 'first-last', 'a-b', '3:4', 'a.b.c', '.', 'a-b.c'],
		error: null,
	});
	const run = await translateAndRun([m], 'M', 'Main');
	expect(run.result.diagnostics).toEqual([]);
	expect({ lines: run.printed, error: run.error }, run.result.modules[0]?.code).toEqual(original);
	const back = reverseModules(
		run.result.modules.map(({ fileName, code }) => ({ fileName, source: code })),
	);
	expect(back.diagnostics).toEqual([]);
	const code = back.modules[0]?.code ?? '';
	expect(code).toContain('JoinParts last:=Trace("last"), first:=Trace("first")');
	expect(code).toContain('Add delta:=4, amount:=items(1)');
	expect(code).toContain(
		'Replace(Count:=1, Find:=Trace("."), Expression:=Trace("a.b.c"), Replace:="-")',
	);
	expect(await runVba(back.modules, 'Main'), code).toEqual(original);
});

it('reports edits that cannot be restored as a single named argument', () => {
	const back = reverseModules([
		{
			fileName: 'M.ts',
			source: `import { boundArgs, namedArg, Debug } from 'vba-to-js/helpers';
export function Main() {
    Show(...boundArgs(['label'], namedArg('label', () => { Debug.Print('edited'); return 'x'; })));
}
export function Show(label: string) { Debug.Print(label); }`,
		},
	]);
	expect(
		back.diagnostics.some((d) => d.message.includes('Expected bound argument expressions')),
	).toBe(true);
});

it('keeps names and storage for qualified and unqualified whole-array arguments', async () => {
	const modules = [
		{
			name: 'State',
			kind: 'standard',
			source: `Option Explicit
Public items(2) As Long
Public Sub Add(ByRef target() As Long, ByVal amount As Long)
    target(1) = target(1) + amount
End Sub
Public Sub Both(ByRef target() As Long, ByRef element As Long)
    target(1) = target(1) + 1
    element = element + target(1)
End Sub`,
		},
		{
			name: 'Report',
			kind: 'standard',
			source: `Option Explicit
Public Sub Main()
    Dim localItems(1) As Long
    Add amount:=2, target:=State.items()
    Add amount:=3, target:=items()
    Add localItems(), amount:=5
    Both element:=State.items(1), target:=State.items()
    Debug.Print (State.items(1) & ":" & localItems(1))
End Sub`,
		},
	] as const;
	const expected = { lines: ['12:5'], error: null };
	expect(
		await runVba(
			modules.map((m) => ({ ...m, code: m.source, fileName: m.name + '.bas', diagnostics: [] })),
			'Main',
		),
	).toEqual(expected);
	expect(await compiledOutput(modules)).toEqual(expected.lines);
	const { result, error, printed } = await translateAndRun(modules, 'Report', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect({ error, lines: printed }, result.modules[1]?.code).toEqual(expected);
	const back = reverseModules(
		result.modules.map(({ fileName, code }) => ({ fileName, source: code })),
	);
	expect(back.diagnostics).toEqual([]);
	const report = back.modules.find((m) => m.name === 'Report')!.code;
	expect(report).toContain('Add amount:=2, target:=State.items');
	expect(report).toContain('Add amount:=3, target:=items');
	expect(report).toContain('Add localItems, amount:=5');
	expect(report).toContain('Both element:=State.items(1), target:=State.items');
	expect(await runVba(back.modules, 'Main'), report).toEqual(expected);
});
