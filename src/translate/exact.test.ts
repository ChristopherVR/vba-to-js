// `exactNumbers`: every digit of a LongLong, Currency or Decimal at the JavaScript boundary.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runVba } from '../compile/test-support/run-vba';
import { configureHelpers } from '../helpers/index';
import type { VbaModuleInput } from '../front/project';
import { reverseModules } from '../reverse/index';
import { translateModules } from './index';

const HELPERS = fileURLToPath(new URL('../helpers/index.ts', import.meta.url)).replace(/\\/g, '/');

/** Translates and imports a project; `host` is what its host module exports. */
async function load(
	modules: readonly VbaModuleInput[],
	exactNumbers: 'bigint' | 'string' | undefined,
	host: Record<string, unknown> = {},
) {
	const result = translateModules(modules, {
		helpersImport: HELPERS,
		...(exactNumbers ? { exactNumbers } : {}),
	});
	expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const dir = mkdtempSync(join(tmpdir(), 'vba-to-js-exact-'));
	for (const m of result.modules) writeFileSync(join(dir, m.fileName), m.code);
	(globalThis as Record<string, unknown>).__exactHost = host;
	writeFileSync(
		join(dir, 'host.ts'),
		'export const host: any = (globalThis as any).__exactHost;\n',
	);
	const exported: Record<string, any> = {};
	for (const m of result.modules)
		exported[m.name] = await import(
			/* @vite-ignore */ pathToFileURL(join(dir, `${m.name}.ts`)).href
		);
	return { result, exported, code: result.modules.map((m) => m.code).join('\n') };
}

const ledger: VbaModuleInput[] = [
	{
		name: 'M',
		kind: 'standard',
		source: `Public Total As LongLong
Public Price As Currency
Public Anything As Variant
Public Label As String
Public Const Big As LongLong = 9007199254740993^
Public Function Count() As LongLong
    Count = "9007199254740993"
End Function
Public Function Small() As LongLong
    Small = 5
End Function
Public Function Cost(ByVal n As Currency, Optional ByVal more As Currency = 1.5) As Currency
    Cost = n + more
End Function
Public Function Dec() As Variant
    Dec = CDec("12345678901234567890.0001")
End Function
Public Function Echo(ByVal v As Variant) As Variant
    Echo = v
End Function
Public Function KindOf(ByVal v As Variant) As String
    KindOf = TypeName(v)
End Function
Public Function Many() As LongLong()
    Dim a(1 To 2) As LongLong
    a(1) = 3
    a(2) = "9007199254740993"
    Many = a
End Function
Public Sub Raise1(ByRef n As LongLong, ByRef c As Currency)
    n = n + 1
    c = c + CCur("0.0001")
End Sub
Public Function Describe() As String
    Describe = CStr(Total) & "|" & CStr(Price) & "|" & TypeName(Anything) & ":" & CStr(Anything)
End Function
Public Function Name1() As String
    Name1 = "x"
End Function`,
	},
	{
		name: 'Account',
		kind: 'class',
		source: `Public Limit As Currency
Public Owner As String
Private mBalance As Currency
Public Property Get Balance() As Currency
    Balance = mBalance
End Property
Public Property Let Balance(ByVal v As Currency)
    mBalance = v
End Property
Public Function Add(ByVal n As Currency) As Currency
    mBalance = mBalance + n
    Add = mBalance
End Function
Public Property Get Part(ByVal i As Long) As LongLong
    Part = CLngLng("9007199254740993") + i
End Property`,
	},
];

describe('exactNumbers', () => {
	it('gives function results, variables and arrays with every digit', async () => {
		const { M } = (await load(ledger, 'bigint')).exported;
		expect(M.exact.Count()).toBe(9007199254740993n);
		expect(M.exact.Small()).toBe(5n);
		expect(M.exact.Big).toBe(9007199254740993n);
		expect(M.exact.Cost('900000000000000.0001')).toBe('900000000000001.5001');
		expect(M.exact.Cost(1n, 2)).toBe('3');
		expect(M.exact.Dec()).toBe('12345678901234567890.0001');
		expect(M.exact.Many()).toEqual([3n, 9007199254740993n]);
		expect(M.exact.Echo(9007199254740993n)).toBe(9007199254740993n);
		expect(M.exact.KindOf(1n)).toBe('LongLong');
		// Members whose values cannot lose digits have no exact form.
		expect('Name1' in M.exact).toBe(false);
		expect('Label' in M.exact).toBe(false);
		// The ordinary members are what they are without the option.
		expect(M.Count()).toBe(9007199254740992);
	});

	it('stores what JavaScript gives, and refuses what the type cannot hold', async () => {
		const { M } = (await load(ledger, 'bigint')).exported;
		M.exact.Total = 9007199254740993n;
		M.exact.Price = '900000000000000.0001';
		M.exact.Anything = 7n;
		expect(M.Describe()).toBe('9007199254740993|900000000000000.0001|LongLong:7');
		expect([M.exact.Total, M.exact.Price, M.exact.Anything]).toEqual([
			9007199254740993n,
			'900000000000000.0001',
			7n,
		]);
		const refused = (number: number) => expect.objectContaining({ number });
		expect(() => (M.exact.Total = 1n << 63n)).toThrow(refused(6));
		expect(() => (M.exact.Total = '99999999999999999999999999999999')).toThrow(refused(6));
		expect(() => (M.exact.Price = '1e5')).toThrow(refused(13));
		expect(() => (M.exact.Price = '1,5')).toThrow(refused(13));
		expect(() => (M.exact.Price = null)).toThrow();
	});

	it('reads and writes ByRef cells', async () => {
		const { M } = (await load(ledger, 'bigint')).exported;
		const n = { value: 9007199254740993n };
		const c = { value: '900000000000000.0001' };
		M.exact.Raise1(n, c);
		expect([n.value, c.value]).toEqual([9007199254740994n, '900000000000000.0002']);
	});

	it('does the same for the members of an instance', async () => {
		const { Account } = (await load(ledger, 'string')).exported;
		const a = new Account.Account();
		a.exact.Balance = '900000000000000.0001';
		expect(a.exact.Add('0.0001')).toBe('900000000000000.0002');
		expect(a.exact.Balance).toBe('900000000000000.0002');
		a.exact.Limit = 12n;
		expect(a.exact.Limit).toBe('12');
		expect(a.exact.get_Part(1)).toBe('9007199254740994');
		expect('Owner' in a.exact).toBe(false);
	});

	it('writes text with a point under any regional settings', async () => {
		const { M } = (await load(ledger, 'string')).exported;
		configureHelpers({ locale: 'de-DE' } as never);
		try {
			expect(M.exact.Cost('1.25')).toBe('2.75');
			expect(M.exact.Count()).toBe('9007199254740993');
			expect(M.exact.Many()).toEqual(['3', '9007199254740993']);
		} finally {
			configureHelpers({});
		}
	});

	it.each([
		['bigint', 9007199254740993n, 5n],
		['string', '9007199254740993', '5'],
	] as const)('gives host objects exact values (%s)', async (form, big, five) => {
		const got: unknown[] = [];
		const late = { Price: 0 as unknown, Take: (...a: unknown[]) => void got.push('late', ...a) };
		const cell = { Value: undefined as unknown };
		const source = `Public Sub Main()
    Dim c As Currency, n As LongLong, s As LongLong, o As Object, v As Variant
    c = "900000000000000.0001"
    n = "9007199254740993"
    s = 5
    v = CDec("0.10")
    ActiveCell.Value = c
    Application.Record n, s, c, v, "text", 3
    Set o = Application.Late
    o.Price = c
    o.Take n, s, c, v, "text", 3
End Sub`;
		const { exported } = await load([{ name: 'M', kind: 'standard', source }], form, {
			ActiveCell: cell,
			Application: { Record: (...a: unknown[]) => void got.push('known', ...a), Late: late },
		});
		exported.M.Main();
		const exact = [big, five, '900000000000000.0001', '0.1', 'text', 3];
		expect(got).toEqual(['known', ...exact, 'late', ...exact]);
		expect(cell.Value).toBe('900000000000000.0001');
		expect(late.Price).toBe('900000000000000.0001');
	});

	it('keeps late-bound numbers between translated classes as VBA holds them', async () => {
		const main = `Public Function Main() As String
    Dim o As Object, r As String
    Set o = New Account
    o.Balance = CCur("900000000000000.0001")
    o.Limit = CCur("2.5")
    r = CStr(o.Balance) & "|" & TypeName(o.Limit) & "|"
    Main = r & CStr(o.Add(CCur("0.0001")))
End Function`;
		const modules = [{ name: 'M', kind: 'standard' as const, source: main }, ledger[1]!];
		const { exported } = await load(modules, 'string');
		expect(exported.M.Main()).toBe('900000000000000.0001|Currency|900000000000000.0002');
	});

	it('declares the types JavaScript sees, and changes nothing without the option', async () => {
		const { code } = await load(ledger, 'bigint');
		expect(code).toContain('Count(): bigint {');
		expect(code).toContain('Cost(n: ExactInput, more?: ExactInput): string {');
		expect(code).toContain('get Balance(): string {');
		expect(code).toContain('export const exact = new MExact();');
		expect((await load(ledger, 'string')).code).toContain('Count(): string {');
		const plain = (await load(ledger, undefined)).code;
		expect(plain).not.toMatch(/exact/i);
	});

	it('translates back to the same VBA', async () => {
		const back = (form: 'bigint' | undefined) => {
			const options = { helpersImport: HELPERS, ...(form ? { exactNumbers: form } : {}) };
			return reverseModules(
				translateModules(ledger, options).modules.map((m) => ({
					fileName: m.fileName,
					source: m.code,
				})),
			);
		};
		const exact = back('bigint');
		expect(exact.diagnostics).toEqual([]);
		expect(exact.modules.map((m) => m.code)).toEqual(back(undefined).modules.map((m) => m.code));
		const run = await runVba(
			exact.modules.map((m) => ({ name: m.name, kind: m.kind, source: m.code })),
			'Describe',
		);
		expect(run.diagnostics).toEqual([]);
	});

	it.each(['bigint', 'string'] as const)(
		'gives records and arrays every digit (%s)',
		async (form) => {
			const source = `Public Type Line
    Amount As Currency
    Name As String
End Type
Public Type Bill
    Id As LongLong
    Note As Variant
    First As Line
    Lines(1 To 2) As Line
    Parts(1 To 2) As LongLong
End Type
Public Last As Bill
Public Function Make() As Bill
    Make.Id = 9007199254740993^
    Make.Note = CDec("0.1")
    Make.First.Amount = 2.5
    Make.First.Name = "n"
    Make.Lines(2).Amount = CCur("900000000000000.0001")
    Make.Parts(1) = 7
    Last = Make
End Function
Public Function Ends(items() As Currency) As Currency
    Ends = items(LBound(items)) + items(UBound(items))
    items(0) = CCur("900000000000000.0001")
End Function
Public Function At(grid() As LongLong) As LongLong
    At = grid(1, 0)
End Function`;
			const { exported } = await load([{ name: 'M', kind: 'standard', source }], form);
			const { exact } = exported.M;
			const whole = (n: bigint) => (form === 'bigint' ? n : String(n));
			const line = (Amount: string, Name = '') => ({ Amount, Name });
			const bill = {
				Id: whole(9007199254740993n),
				Note: '0.1',
				First: line('2.5', 'n'),
				Lines: [line('0'), line('900000000000000.0001')],
				Parts: [whole(7n), whole(0n)],
			};
			expect(exact.Make()).toEqual(bill);
			expect(exact.Last).toEqual(bill);
			const items = [1n, '2.5', '900000000000000.0001'];
			expect(exact.Ends(items)).toBe('900000000000001.0001');
			expect(items).toEqual(['900000000000000.0001', '2.5', '900000000000000.0001']);
			expect(exact.At([[1n], ['9007199254740993']])).toBe(whole(9007199254740993n));
			expect(() => exact.Ends(['x'])).toThrow(expect.objectContaining({ number: 13 }));
		},
	);

	it('leaves the library objects of the project and CallByName their VBA types', async () => {
		const main = `Public Function Main() As String
    Dim c As Object, o As Object, n As LongLong, u As Currency
    n = 9007199254740993^
    u = CCur("900000000000000.0001")
    Set c = New Collection
    c.Add u
    c.Add Item:=n
    Set o = New Account
    CallByName o, "Balance", vbLet, u
    Main = TypeName(c(1)) & TypeName(c(2)) & CStr(o.Balance) & CStr(CallByName(o, "Add", vbMethod, CCur("0.0001")))
End Function`;
		const modules = [{ name: 'M', kind: 'standard' as const, source: main }, ledger[1]!];
		const want = 'CurrencyLongLong900000000000000.0001900000000000000.0002';
		for (const form of [undefined, 'bigint', 'string'] as const)
			expect((await load(modules, form)).exported.M.Main()).toBe(want);
	});

	it('passes every digit through CallByName to a Variant parameter', async () => {
		const main = `Public Function Main() As String
    Dim o As Object, v As Variant
    Set o = New Box
    v = CallByName(o, "Same", vbMethod, 9007199254740993^)
    Main = TypeName(v) & CStr(v)
End Function`;
		const box = `Public Function Same(ByVal v As Variant) As Variant
    Same = v
End Function`;
		const modules = [
			{ name: 'M', kind: 'standard' as const, source: main },
			{ name: 'Box', kind: 'class' as const, source: box },
		];
		for (const form of ['bigint', 'string'] as const)
			expect((await load(modules, form)).exported.M.Main()).toBe('LongLong9007199254740993');
	});
});
