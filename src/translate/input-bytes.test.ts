import { expect, it } from 'vitest';
import { createInterpreter } from 'vba-interpreter';
import { JA_JP } from 'vba-interpreter/runtime';
import { printed } from '../compile/test-support/run-vba';
import { browserPlatform, MemoryFileSystem } from '../helpers/index';
import { reverseModules } from '../reverse/index';
import { translateAndRun } from './test-support/run';

async function read(bytes: Uint8Array, source: string, expected: string[]) {
	const session = () => ({
		locale: JA_JP,
		platform: browserPlatform({ files: new MemoryFileSystem({ files: { raw: bytes } }) }),
	});
	const module = (source: string) => ({ name: 'M', kind: 'standard' as const, source });
	const run = async (source: string) => {
		const output: string[] = [];
		const interpreter = createInterpreter({
			modules: [module(source)],
			session: { ...session(), debug: { print: (line) => output.push(line) } },
		});
		try {
			expect(interpreter.diagnostics).toEqual([]);
			const result = await interpreter.run('Main');
			expect(result.ok, JSON.stringify(result)).toBe(true);
			expect(output).toEqual(expected);
		} finally {
			interpreter.dispose();
		}
	};
	await run(source);
	expect(await printed([module(source)], { session: session() })).toEqual(expected);
	const translated = await translateAndRun([module(source)], 'M', 'Main', {}, session());
	expect(translated.result.diagnostics).toEqual([]);
	expect(translated.error).toBeNull();
	expect(translated.printed).toEqual(expected);
	const back = reverseModules(
		translated.result.modules.map(({ fileName, code }) => ({ fileName, source: code })),
	);
	expect(back.diagnostics).toEqual([]);
	const code = back.modules[0]!.code;
	await run(code);
	return code;
}

it('reads a raw byte array, including a trailing zero and both file-number spellings', async () => {
	const back = await read(
		Uint8Array.of(0x82, 0xa0, 0, 255, 0),
		`Option Explicit
Sub Main()
    Dim bytes() As Byte, pair As String
    Open "raw" For Binary As #1
    bytes = InputB(3, #1)
    Debug.Print Hex(bytes(0)) & ":" & Hex(bytes(1)) & ":" & bytes(2)
    Debug.Print Loc(1) & ":" & Seek(1)
    pair = InputB$(2, 1)
    Debug.Print Hex(AscW(pair)) & ":" & LenB(pair)
    Close #1
End Sub`,
		['82:A0:0', '3:4', 'FF:2'],
	);
	expect(back).toContain('InputB(3, #1)');
	expect(back).toContain('InputB$(2, 1)');
});

it('keeps unmatched bytes during comparisons and concatenation', async () => {
	await read(
		Uint8Array.of(65, 65),
		`Option Explicit
Sub Main()
    Dim x As String, y As String
    Open "raw" For Binary As #1
    x = InputB(1, #1)
    y = InputB$(1, #1)
    Debug.Print CStr(x = y) & ":" & Hex(AscW(x & y))
    Close #1
End Sub`,
		['True:4141'],
	);
});

it('mixes DBCS characters and raw bytes without advancing after a short read', async () => {
	const back = await read(
		Uint8Array.of(0x82, 0xa0, 0x82, 0xa0, 65),
		`Option Explicit
Sub Main()
    Dim b As String, first As String, n As Long
    Open "raw" For Input As #1
    first = Input$(1, #1)
    b = InputB(2, #1)
    Debug.Print first & StrConv(b, vbUnicode)
    On Error Resume Next
    b = InputB$(2, #1)
    n = Err.Number
    On Error GoTo 0
    Debug.Print n & ":" & Seek(1) & ":" & Input(1, #1)
    Close #1
End Sub`,
		['ああ', '62:5:A'],
	);
	expect(back).toContain('Input$(1, #1)');
});
