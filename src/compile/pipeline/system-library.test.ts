import { describe, expect, it } from 'vitest';
import { memorySettings, type VbaPlatform } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions } from './compile';

const clock = () => new Date(Date.UTC(2024, 0, 15, 15, 4, 5));

async function lines(
	body: string,
	options: { platform?: VbaPlatform; session?: CompileOptions['session']; more?: string } = {},
): Promise<string[]> {
	const out: string[] = [];
	const program = compileProgram({
		modules: [
			{
				name: 'M',
				kind: 'standard',
				source: `Sub Main()\n${body}\nEnd Sub\n${options.more ?? ''}`,
			},
		],
		session: {
			...(options.platform ? { platform: options.platform } : {}),
			clock,
			utcOffset: () => 0,
			debug: { print: (text) => out.push(text.trim()) },
			...options.session,
		},
	});
	const r = await program.run('Main');
	return [...out, ...(r.ok ? [] : [`error ${r.status} ${r.error?.number}`])];
}

describe('the clock and the calendar', () => {
	it('moves the clock of the session, not the machine', async () => {
		expect(
			await lines(`Date = #5/6/2020#: Time = "1:02:03 PM"
Debug.Print Now
VBA.DateTime.Date = "2/1/2021": Debug.Print Date & " " & Time`),
		).toEqual(['5/6/2020 1:02:03 PM', '2/1/2021 1:02:03 PM']);
	});

	it.each(['Date = #12/31/1979#', 'Date = #1/1/2100#', 'Calendar = 2'])(
		'refuses %s',
		async (body) => expect(await lines(body)).toEqual(['error runtime 5']),
	);

	it('reads and writes dates in the Hijri calendar', async () => {
		expect(
			await lines(`Dim d As Date: d = #1/15/2024#
Calendar = vbCalHijri
Debug.Print d & " " & Year(d) & " " & Format(d, "d mmmm yyyy")
Debug.Print DateSerial(1445, 7, 5) = d, CDate("7/5/45") = d, CDate("1 Ramadan 1445")
Debug.Print DateAdd("m", 7, #2/9/2024#) & " " & DatePart("y", d) & " " & Date$
Debug.Print IsDate("7/30/1445") & IsDate("8/30/1445")
Calendar = vbCalGreg: Debug.Print d & Calendar`),
		).toEqual([
			'7/5/1445 1445 5 Rajab 1445',
			'True          True          9/1/1445',
			'2/29/1446 182 07-05-1445',
			'TrueFalse',
			'1/15/20240',
		]);
	});

	it('has no Hijri date before the calendar begins', async () => {
		expect(await lines('Calendar = vbCalHijri: Debug.Print Year(#1/1/500#)')).toEqual([
			'error runtime 5',
		]);
	});
});

describe('addresses', () => {
	it('gives stable, distinct addresses with the element size between elements', async () => {
		expect(
			await lines(
				`Dim a(3) As Long, s As String, t As String, c As New Collection
Debug.Print VarPtr(a(1)) - VarPtr(a(0)) & (VarPtr(s) = VarPtr(s)) & (VarPtr(s) = VarPtr(t))
Debug.Print StrPtr(vbNullString) & (StrPtr("") = 0) & (ObjPtr(c) = ObjPtr(c)) & ObjPtr(Nothing)
Debug.Print Id(AddressOf Callback) <> 0`,
				{
					more: 'Sub Callback()\nEnd Sub\nFunction Id(ByVal p As LongPtr) As LongPtr\nId = p\nEnd Function',
				},
			),
		).toEqual(['4TrueFalse', '0FalseTrue0', 'True']);
	});

	it('refuses AddressOf of something that is not a procedure', async () => {
		expect((await lines('Debug.Print CStr(AddressOf Nope)'))[0]).toMatch(/^error compile/);
	});

	it('refuses AddressOf outside an argument', async () => {
		expect(await lines('Dim p As LongPtr: p = AddressOf Main')).toEqual(['error compile 0']);
	});
});

describe('settings', () => {
	const save = 'SaveSetting "App", "S", "K", "v": ';

	it('needs a store from the host', async () => {
		expect(await lines(save)).toEqual(['error runtime 445']);
	});

	it('keeps, lists and deletes settings', async () => {
		const platform = { name: 'test', settings: memorySettings() };
		expect(
			await lines(
				`${save}Debug.Print GetSetting("app", "s", "k") & GetSetting("App", "S", "x", "none")
Dim v: v = GetAllSettings("App", "S"): Debug.Print v(0, 0) & v(0, 1)
DeleteSetting "App", "S": Debug.Print IsEmpty(GetAllSettings("App", "S"))
DeleteSetting "App", "S"`,
				{ platform },
			),
		).toEqual(['vnone', 'Kv', 'True', 'error runtime 5']);
	});

	it('bounds what the memory store holds', async () => {
		const loop = 'Dim i: For i = 1 To 5: SaveSetting "A", "S", "K" & i, "0123456789": Next';
		for (const settings of [memorySettings({ maxEntries: 3 }), memorySettings({ maxChars: 40 })])
			expect(await lines(loop, { platform: { name: 'test', settings } })).toEqual([
				'error runtime 7',
			]);
	});
});

describe('the rest of Interaction', () => {
	it('knows the enumerations and qualifies by module', async () => {
		expect(
			await lines(`Dim r As VbMsgBoxResult: r = VbMsgBoxResult.vbYes
Debug.Print r & vbKeyF1 & VBA.VbTriState.vbTrue & ColorConstants.vbRed & VBA.Interaction.IIf(True, 1, 2)`),
		).toEqual(['6112-12551']);
	});

	it('passes the help arguments of a dialog to the host', async () => {
		const seen: unknown[] = [];
		const ui = {
			msgBox: (...args: unknown[]) => (seen.push(args), 1),
			inputBox: (...args: unknown[]) => (seen.push(args), 'x'),
			beep: () => void seen.push('beep'),
		};
		await lines('MsgBox "a", , "t", "h.hlp", 5: InputBox "b", , , 10, 20: Beep', {
			session: { ui },
		});
		expect(seen).toMatchObject(
			[['a', 0, 't', { file: 'h.hlp', context: 5 }], ['b', {}, '', { x: 10, y: 20 }], 'beep'].map(
				(row) => (Array.isArray(row) && row[0] === 'b' ? expect.any(Array) : row),
			),
		);
	});

	it('wants both help arguments or neither', async () => {
		expect(
			await lines('MsgBox "a", , "t", "h.hlp"', {
				session: { ui: { msgBox: () => 1, inputBox: () => '' } },
			}),
		).toEqual(['error runtime 5']);
	});

	it('joins Debug.Print lines left open by a separator, up to a bound', async () => {
		expect(await lines('Debug.Print "a";\nDebug.Print "b";')).toEqual(['ab']);
		const out = await lines('Dim i\nFor i = 1 To 300: Debug.Print String(1000, "x");: Next');
		expect(out.length).toBeGreaterThan(3);
		expect(Math.max(...out.map((line) => line.length))).toBeLessThan(70_000);
	});

	it('makes early-bound scripting objects', async () => {
		expect(
			await lines(`Dim d As New Scripting.Dictionary, r As RegExp, f As FileSystemObject
Set r = New RegExp: r.Pattern = "b+"
d.CompareMode = TextCompare: d("A") = 1
Debug.Print d("a") & r.Test("abb") & (ForAppending = 8)`),
		).toEqual(['1TrueTrue']);
	});

	it('refuses an object of another class in a declared variable', async () => {
		expect(
			await lines('Dim c As Collection: Set c = CreateObject("Scripting.Dictionary")'),
		).toEqual(['error runtime 13']);
	});
});

describe('Compare arguments', () => {
	it('takes a locale identifier as a text comparison', async () => {
		expect(
			await lines(`Debug.Print InStr(1, "xABC", "abc", 1033) & StrComp("a", "A", 1043)
Debug.Print Replace("aA", "A", "b", , , 1024) & UBound(Split("1x2X3", "x", , 2057))
Debug.Print InStr(1, "a", "A", 3)`),
		).toEqual(['20', 'bb2', 'error runtime 5']);
	});

	it('reads Option Compare Database as a text comparison', async () => {
		const out: string[] = [];
		const program = compileProgram({
			modules: [
				{
					name: 'M',
					kind: 'standard',
					source: 'Option Compare Database\nSub Main()\nDebug.Print "a" = "A"\nEnd Sub',
				},
			],
			session: { debug: { print: (text) => out.push(text) } },
		});
		await program.run('Main');
		expect(out).toEqual(['True']);
	});
});

describe('Not of an array variable', () => {
	it('tells whether a dynamic array has storage', async () => {
		expect(
			await lines(`Dim a() As Long, b(2) As String
Debug.Print ((Not a) = -1) & ((Not Not a) = 0) & ((Not Not b) <> 0)
ReDim a(1): Debug.Print ((Not a) = -1) & CBool(Not Not a)
Erase a: Debug.Print (Not a) = -1`),
		).toEqual(['TrueTrueTrue', 'FalseTrue', 'True']);
	});

	it('is a type mismatch for an array in a Variant', async () => {
		expect(await lines('Dim v: v = Array(1): Debug.Print Not v')).toEqual(['error runtime 13']);
	});
});
