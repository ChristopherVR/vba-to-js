import { describe, expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { translateAndRun } from './test-support/run';

async function run(body: string) {
	const source = `Option Explicit
Sub Main()
${body}
End Sub
`;
	const { result, error, printed } = await translateAndRun(
		[{ name: 'M', kind: 'standard', source }],
		'M',
		'Main',
	);
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	const back = reverseModules(
		result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(back.diagnostics).toEqual([]);
	return {
		code: back.modules[0]?.code,
		lines: printed.map((line) => line.trim().replace(/\s+/g, ' ')),
	};
}

describe('translated scripting objects', () => {
	it('dispatches named arguments to the receiving object and preserves them on reversal', async () => {
		const { code, lines } = await run(`    Dim d As Object, c As Object
    Set d = CreateObject("scripting.dictionary")
    With d
        .CompareMode = vbTextCompare
        .Add Item:="red", Key:="a"
        .Key("A") = "b"
        Debug.Print .Item(Key:="B")
    End With
    Set c = New Collection
    c.Add "second"
    c.Add Before:=1, Item:="first"
    Debug.Print c(1), c(2)
    On Error Resume Next
    d.Add Impossible:="z", Item:="blue"
    Debug.Print Err.Number, d.Count`);
		expect(lines).toEqual(['red', 'first second', '448 1']);
		expect(code).toContain('.Add Item:="red", Key:="a"');
		expect(code).toContain('.Key("A") = "b"');
		expect(code).toContain('.Item(Key:="B")');
		expect(code).toContain('c.Add Before:=1, Item:="first"');
	});

	it('keeps nested references and distinguishes indexed Set from Let', async () => {
		const { code, lines } = await run(`    Dim outer As Variant, inner As Object, key As Variant
    Set outer = CreateObject("Scripting.Dictionary")
    Set inner = CreateObject("Scripting.Dictionary")
    Set outer.Item("one") = inner
    outer("one")("two") = 42
    For Each key In outer
        Debug.Print key, outer(key) Is inner, inner("two")
    Next
    On Error Resume Next
    Set outer("bad") = 42
    Debug.Print Err.Number, outer.Count`);
		expect(lines).toEqual(['one True 42', '424 1']);
		expect(code).toContain('Set outer.Item("one") = inner');
		expect(code).toContain('outer("one")("two") = 42');
	});

	it('keeps Match and SubMatches usable through default members and iteration', async () => {
		const { lines } = await run(`    Dim re As Object, m As Object, text As Variant
    Set re = CreateObject("VBScript.RegExp")
    re.Pattern = "([A-Z]+)([0-9]+)"
    re.Global = True
    For Each m In re.Execute("X12 AB34")
        text = m
        Debug.Print text, m.FirstIndex, m.SubMatches(0), m.SubMatches(1)
    Next`);
		expect(lines).toEqual(['X12 0 X 12', 'AB34 4 AB 34']);
	});
});
