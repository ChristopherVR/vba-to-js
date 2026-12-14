// A Let of an object (`x = obj` without Set) reads the object's default member, as VBA does: error
// 91 for Nothing and 438 for an object without one. The expected results were observed in Excel
// through its COM automation; the numeric subtype of a Variant is not compared (translated
// numbers are plain JavaScript numbers).
import { describe, expect, it } from 'vitest';
import type { VbaModuleInput } from '../front/project';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateModules } from './index';
import { translateAndRun } from './test-support/run';

type TestModule = VbaModuleInput & { readonly kind: 'standard' | 'class' };

const CLASSES: readonly TestModule[] = [
	{
		name: 'CK',
		kind: 'class',
		source:
			'Public Tag As String\r\nPublic Function Name() As String\r\n    Name = "k"\r\nEnd Function\r\n',
	},
	{
		name: 'CD',
		kind: 'class',
		source: [
			'Private mV As Variant',
			'Public Property Get Value() As Variant',
			'Attribute Value.VB_UserMemId = 0',
			'    If IsObject(mV) Then Set Value = mV Else Value = mV',
			'End Property',
			'Public Property Let Value(ByVal v As Variant)',
			'    mV = v',
			'End Property',
			'Public Property Set Value(ByVal v As Variant)',
			'    Set mV = v',
			'End Property',
			'',
		].join('\r\n'),
	},
	{
		name: 'CF',
		kind: 'class',
		source: [
			'Public Function Total() As Long',
			'Attribute Total.VB_UserMemId = 0',
			'    Total = 42',
			'End Function',
			'Public Function Value() As Long',
			'    Value = -1',
			'End Function',
			'',
		].join('\r\n'),
	},
	{
		name: 'CH',
		kind: 'class',
		source: [
			'Private mP As Variant',
			'Public Property Let P(ByVal v As Variant)',
			'    mP = v',
			'End Property',
			'Public Property Get P() As Variant',
			'    P = mP',
			'End Property',
			'',
		].join('\r\n'),
	},
];

const HEAD = [
	'Type T',
	'    f As Variant',
	'End Type',
	'Function RetObj(o As Object) As Variant',
	'    RetObj = o',
	'End Function',
	'Function RetTyped(o As CK) As String',
	'    RetTyped = o',
	'End Function',
	'Function RetLater(o As CK) As Variant',
	'    RetLater = o',
	'    Debug.Print "unreached"',
	'End Function',
	'Function RetSet(o As CK) As Variant',
	'    Set RetSet = o',
	'End Function',
	'',
].join('\r\n');

const DIMS =
	'Dim o As New CK, n As Object, x, s As String, a(1), h As New CH, t As T, l As Long, f As New CF\r\n' +
	'    Dim d As CD, d2 As CD\r\n    Set d = New CD: Set d2 = New CD\r\n';

const inputs = (body: string): readonly TestModule[] => [
	{
		name: 'M',
		kind: 'standard',
		source: `${HEAD}Sub Main()\r\n    ${DIMS}    ${body}\r\nEnd Sub\r\n`,
	},
	...CLASSES,
];

const run = (body: string, host: Record<string, unknown> = {}) =>
	translateAndRun(inputs(body), 'M', 'Main', host);

const errorNumber = (e: unknown): unknown => (e as { number?: unknown } | null)?.number;

describe('a Let of an object reads its default member', () => {
	it.each([
		['to a Variant', 'x = o', 438],
		['of Nothing to a Variant', 'x = n', 91],
		['to a String', 's = o', 438],
		['of Nothing to a String', 's = n', 91],
		['to an array element', 'a(1) = o', 438],
		['to a property', 'h.P = o', 438],
		['to a record field', 't.f = o', 438],
		['to a function result returned at once', 'x = RetObj(o)', 438],
		['to a typed function result', 's = RetTyped(o)', 438],
		['to a function result assigned before the end', 'x = RetLater(o)', 438],
		['of an object held by an Object variable', 'Set n = o: x = n', 438],
		['in parentheses', 'x = (o)', 438],
	])('raises the error Excel raises: Let %s', async (_, body, number) => {
		const r = await run(body);
		expect(r.result.diagnostics).toEqual([]);
		expect(r.printed).toEqual([]);
		expect(errorNumber(r.error)).toBe(number);
	});

	it.each([
		['to a Variant', 'd = 5: x = d: Debug.Print x', [' 5 ']],
		['to a Long', 'd = 5: l = d: Debug.Print l', [' 5 ']],
		['to an array element', 'd = 7: a(0) = d: Debug.Print a(0)', [' 7 ']],
		['to a property', 'd = 8: h.P = d: Debug.Print h.P', [' 8 ']],
		['through an Object variable', 'Set n = d: d = 3: x = n: Debug.Print x', [' 3 ']],
		['into another default member', 'd = 1: d2 = d: Debug.Print d2', [' 1 ']],
		[
			'of a default Function, not a member named Value',
			'x = f: Debug.Print x: s = f: Debug.Print s',
			[' 42 ', '42'],
		],
		// Excel reads the default member once: an object it returns is stored as that object.
		['once', 'd = 5: Set d2.Value = d: x = d2: Debug.Print TypeName(x), x', ['CD             5 ']],
	])('stores the default member: Let %s', async (_, body, printed) => {
		const r = await run(body);
		expect(r.error).toBeNull();
		expect(r.printed).toEqual(printed);
	});

	it('leaves Set, arguments and Set results alone', async () => {
		const r = await run(
			'Set x = o: Debug.Print TypeName(x): Debug.Print TypeName(RetSet(o)): Debug.Print TypeName(RetObj(d))',
		);
		expect(r.error).toBeNull();
		expect(r.printed).toEqual(['CK', 'CK', 'Empty']);
	});

	it('reads a host object through its default member, and refuses one without', async () => {
		const host = { ActiveCell: { Value: 7 }, Application: { Name: 'app' } };
		const read = await run('x = ActiveCell: Debug.Print x', host);
		expect(read.error).toBeNull();
		expect(read.printed).toEqual([' 7 ']);
		const refused = await run('x = Application', host);
		expect(errorNumber(refused.error)).toBe(438);
	});

	it('names a known default member and copies any array it returns to a Variant', async () => {
		const { result } = await run('x = o: x = d: s = f: x = n');
		const code = result.modules.find((m) => m.fileName === 'M.ts')?.code ?? '';
		expect(code).toContain(`x = copyArray(asVariant(o.value, ''));`);
		expect(code).toContain(`x = copyArray(asVariant(d, 'Value'));`);
		expect(code).toContain(`s = asString(asVariant(f.value, 'Total'));`);
		expect(code).toContain('x = copyArray(asVariant(n));');
		expect(code).toContain('return copyArray(asVariant(o));');
		expect(code).toContain('return o;');
	});
});

it('writes a typed object array element through its default property without replacing it', async () => {
	const body = `Dim objects(1) As CD
    Set objects(0) = d
    objects(0) = 23
    Debug.Print d.Value
    Set objects(0) = d2
    objects(0) = 41
    Debug.Print (d.Value & ":" & d2.Value)`;
	const source = inputs(body);
	const expected = [' 23 ', '23:41'];
	expect(
		await runVba(
			source.map((m) => ({
				name: m.name,
				kind: m.kind,
				code: m.source,
				fileName: m.name,
				diagnostics: [],
			})),
			'Main',
		),
	).toEqual({ lines: expected, error: null });
	const r = await run(body);
	expect(r.result.diagnostics).toEqual([]);
	expect(r.error).toBeNull();
	expect(r.printed).toEqual(expected);
	const restored = reverseModules(
		r.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(restored.diagnostics).toEqual([]);
	expect(await runVba(restored.modules, 'Main')).toEqual({ lines: expected, error: null });
	const standalone = translateModules(source, { helpers: 'standalone' });
	const main = standalone.modules.find((m) => m.fileName === 'M.ts')?.code ?? '';
	expect(standalone.diagnostics).toEqual([]);
	expect(main).toContain("from './vba-helpers.js'");
	expect(main).toContain(`vbLetDefault(objects[0], asNumericVariant(23, 'Integer'), 'Value')`);
	expect(main).not.toContain('vba-to-js/helpers');
	expect(standalone.support.find((f) => f.fileName === 'vba-helpers.d.ts')?.code).toMatch(
		/export \{[^}]*\bvbLetDefault\b/,
	);
});
it('writes the declared default Let rather than a different Value property', async () => {
	const source = [
		{
			name: 'M',
			kind: 'standard' as const,
			source: `Sub Main()
    Dim cell As CScore, cells(1) As CScore
    Set cell = New CScore
    cell.Value = 99
    Set cells(0) = cell
    cells(0) = 23
    Debug.Print (cell.Score & ":" & cell.Value)
    cell = 41
    Debug.Print (cell.Score & ":" & cell.Value)
End Sub
`,
		},
		{
			name: 'CScore',
			kind: 'class' as const,
			source: `Public Value As Long
Private stored As Long
Public Property Get Score() As Long
Attribute Score.VB_UserMemId = 0
    Score = stored
End Property
Public Property Let Score(ByVal amount As Long)
    stored = amount
End Property
`,
		},
	];
	const expected = { lines: ['23:99', '41:99'], error: null };
	expect(
		await runVba(
			source.map((m) => ({
				name: m.name,
				kind: m.kind,
				code: m.source,
				fileName: m.name,
				diagnostics: [],
			})),
			'Main',
		),
	).toEqual(expected);
	const translated = await translateAndRun(source, 'M', 'Main');
	expect(translated.result.diagnostics).toEqual([]);
	expect(translated.result.modules.find((m) => m.fileName === 'M.ts')?.code).toContain(
		`vbLetDefault(cells[0], asNumericVariant(23, 'Integer'), 'Score')`,
	);
	expect({ lines: translated.printed, error: translated.error }).toEqual(expected);
	const restored = reverseModules(
		translated.result.modules.map((m) => ({
			fileName: m.fileName,
			source: m.code,
		})),
	);
	expect(restored.diagnostics).toEqual([]);
	expect(await runVba(restored.modules, 'Main')).toEqual(expected);
});
