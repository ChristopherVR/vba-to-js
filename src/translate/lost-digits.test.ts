// What JavaScript gets for a LongLong, a Currency or a Decimal in a project translated without
// `exactNumbers`: a plain number where one holds every digit, and never a rounded one.
import { afterEach, describe, expect, it } from 'vitest';
import type { VbaModuleInput } from '../front/project';
import { configureHelpers } from '../helpers/index';
import { loadTranslated } from './test-support/load';

const overflow = expect.objectContaining({ number: 6 });

const modules: VbaModuleInput[] = [
	{
		name: 'M',
		kind: 'standard',
		source: `Public Total As LongLong
Public Price As Currency
Public Many(1 To 2) As LongLong
Public Function Whole(ByVal text As String) As LongLong
    Whole = text
End Function
Public Function Money(ByVal text As String) As Currency
    Money = text
End Function
Public Function Dec(ByVal text As String) As Variant
    Dec = CDec(text)
End Function
Public Sub Fill(ByVal text As String)
    Total = text
    Price = CCur("900000000000000.0001")
    Many(1) = text
End Sub
Public Function Shown() As String
    Shown = CStr(Total) & "|" & CStr(Price)
End Function
Public Function Pass(ByVal o As Object, ByVal how As Long, ByVal text As String) As Long
    Dim n As LongLong
    n = text
    On Error Resume Next
    Select Case how
        Case 1: o.Take n
        Case 2: o.Value = n
        Case 3: CallByName o, "Take", vbMethod, n
        Case 4: CallByName o, "Value", vbLet, n
        Case 5: Host.Take n
        Case 6: Host.Value = n
    End Select
    Pass = Err.Number
End Function
Public Function Late() As String
    Dim o As Object, n As LongLong, v As Variant
    n = 9007199254740993^
    Set o = New Box
    v = CallByName(o, "Same", vbMethod, n)
    Late = TypeName(v) & CStr(v)
    CallByName o, "Held", vbLet, n
    Late = Late & "|" & CStr(o.Held) & "|" & CStr(o.Same(n))
    o.Held = n + 1
    Late = Late & "|" & CStr(o.Held)
End Function`,
	},
	{
		name: 'Box',
		kind: 'class',
		source: `Public Held As Variant
Public Function Same(ByVal v As Variant) As Variant
    Same = v
End Function`,
	},
];

const load = async (host: Record<string, unknown> = {}) =>
	(await loadTranslated(modules, {}, host)).exported.M;

afterEach(() => void configureHelpers({}));

describe('numbers a JavaScript number cannot hold', () => {
	it('gives a plain number whenever it has every digit', async () => {
		const M = await load();
		for (const n of [5, -7, 9007199254740991, 9007199254740992, 1234567890123456])
			expect(M.Whole(String(n))).toBe(n);
		expect(M.Whole('1152921504606846976')).toBe(2 ** 60);
		expect(M.Money('0.1')).toBe(0.1);
		expect(M.Money('123456789012.3456')).toBe(123456789012.3456);
		expect(M.Dec('0.10')).toBe(0.1);
		expect(M.Dec('0.0000000000000000000000000001')).toBe(1e-28);
		expect(M.Dec('1234567890123456')).toBe(1234567890123456);
	});

	it('raises error 6 instead of losing digits', async () => {
		const M = await load();
		expect(() => M.Whole('9007199254740993')).toThrow(overflow);
		expect(() => M.Whole('-9223372036854775807')).toThrow(/9223372036854775807/);
		expect(() => M.Money('900719925474099.3')).toThrow(overflow);
		expect(() => M.Dec('9007199254740993.5')).toThrow(overflow);
		expect(() => M.Dec('9007199254740993')).toThrow(overflow);
	});

	it('gives a Decimal the precision of a Double, as Office does in a cell', async () => {
		const M = await load();
		expect(M.Dec('0.3333333333333333333333333333')).toBe(1 / 3);
		expect(M.Dec('-66.66666666666666666666666667')).toBe(-200 / 3);
	});

	it('rounds where the project asks for it', async () => {
		const M = await load();
		configureHelpers({ roundNumbers: true });
		expect(M.Whole('9007199254740993')).toBe(9007199254740992);
		expect(M.Dec('9007199254740993')).toBe(9007199254740992);
	});

	it('lets nobody calculate with a rounded variable or element', async () => {
		const M = await load();
		M.Fill('9007199254740993');
		expect(M.Shown()).toBe('9007199254740993|900000000000000.0001');
		for (const value of [M.Total, M.Many[1], M.Price]) {
			expect(() => value + 1).toThrow(overflow);
			expect(() => value > 1).toThrow(overflow);
			expect(() => Number(value)).toThrow(overflow);
			expect(() => JSON.stringify({ value })).toThrow(overflow);
		}
		expect(`${M.Total}`).toBe('9007199254740993');
		expect(String(M.Price)).toBe('900000000000000.0001');
		M.Fill('9007199254740992');
		expect(M.Total + 0).toBe(9007199254740992);
		expect(JSON.stringify([M.Many[1]])).toBe('[9007199254740992]');
		M.Fill('12');
		expect(M.Total).toBe(12);
	});

	it('gives objects of the host plain numbers, and error 6 to VBA where none will do', async () => {
		const got: unknown[] = [];
		const make = () => ({
			Take: (n: unknown) => void got.push(n),
			set Value(n: unknown) {
				got.push(n);
			},
		});
		const M = await load({ Host: make() });
		const target = make();
		for (const how of [1, 2, 3, 4, 5, 6]) {
			expect(M.Pass(target, how, '9007199254740993')).toBe(6);
			expect(got).toEqual([]);
			expect(M.Pass(target, how, '1234567890123456')).toBe(0);
			expect(got.splice(0)).toEqual([1234567890123456]);
		}
	});

	it('keeps every digit between classes of the project', async () => {
		const M = await load();
		expect(M.Late()).toBe(
			'LongLong9007199254740993|9007199254740993|9007199254740993|9007199254740994',
		);
	});
});
