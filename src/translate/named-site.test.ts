import { expect, it } from 'vitest';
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
