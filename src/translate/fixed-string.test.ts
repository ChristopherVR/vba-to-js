import { describe, expect, it } from 'vitest';
import { asFixedString, fixedString, newFixedStringArray } from '../helpers/index';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';

async function check(source: string, lines: string[]) {
	const run = await translateAndRun(
		[{ name: 'Widths', kind: 'standard', source }],
		'Widths',
		'Main',
	);
	expect(run.result.diagnostics).toEqual([]);
	expect(run.error).toBeNull();
	expect(run.printed).toEqual(lines);
	const back = reverseModules(
		run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(back.diagnostics).toEqual([]);
	expect(await runVba(back.modules, 'Main')).toEqual({ lines, error: null });
	return back.modules[0]?.code;
}

describe('fixed-length strings', () => {
	it('starts with NULs, pads and truncates assignments, including ByRef and Static', async () => {
		await check(
			`Private m As String * 3
Sub Change(ByRef s As String)
    s = "abcdef"
    Debug.Print "[" & s & "]"
    s = "x"
End Sub
Sub Main()
    Dim t As String * 4
    Static saved As String * 5
    Debug.Print Len(t); Asc(t); Asc(m); Asc(saved)
    Change t
    Debug.Print "[" & t & "]"
    m = "abcdef"
    saved = m
    Debug.Print "[" & m & "][" & saved & "]"
End Sub
`,
			[' 4  0  0  0 ', '[abcd]', '[x   ]', '[abc][abc  ]'],
		);
	});

	it('keeps declared widths on arrays, nested record fields and record copies', async () => {
		const code = await check(
			`Private Type Detail
    Code As String * 3
End Type
Private Type Row
    Info As Detail
    Tags(2 To 3) As String * 4
End Type
Sub Main()
    Dim a As Row, b As Row, words(2 To 4) As String * 4
    Debug.Print Asc(words(2)); Asc(a.Info.Code)
    a.Info.Code = "1"
    a.Tags(2) = "first"
    b = a
    b.Info.Code = "4567"
    b.Tags(2) = "x"
    words(2) = "!"
    Debug.Print "[" & a.Info.Code & "][" & b.Info.Code & "]"
    Debug.Print "[" & a.Tags(2) & "][" & b.Tags(2) & "][" & words(2) & "]"
    Erase words
    Debug.Print Asc(words(2))
End Sub
`,
			[' 0  0 ', '[1  ][456]', '[firs][x   ][!   ]', ' 0 '],
		);
		expect(code).toContain('Tags(2 To 3) As String * 4');
		expect(code).toContain('Dim words(2 To 4) As String * 4');
	});

	it('validates widths before allocating or padding', () => {
		for (const width of [0, -1, 1.5, 65527, Infinity]) {
			const invalid = expect.objectContaining({ number: 5 });
			expect(() => fixedString(width)).toThrow(invalid);
			expect(() => asFixedString('x', width)).toThrow(invalid);
			expect(() => newFixedStringArray(width, 1)).toThrow(invalid);
		}
		expect(fixedString(65526)).toHaveLength(65526);
	});
});
