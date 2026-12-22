import { browserPlatform } from 'vba-interpreter/browser';
import { LIBRARY_CONSTANTS, LIBRARY_FUNCTIONS } from 'vba-interpreter/semantic';
import { describe, expect, it } from 'vitest';
import { libraryTsName } from '../bridge/names';
import * as constants from './constants';
import * as helpers from './index';
import {
	ArrayOf,
	CInt,
	CStr,
	Collection,
	Concat,
	Debug,
	Err,
	Erase,
	Format,
	InStr,
	IntDiv,
	Join,
	LBound,
	Mid,
	Null,
	ReDim,
	ReDimPreserve,
	Split,
	TypeName,
	UBound,
	configureHelpers,
	copy,
	dateLit,
	newArray,
	ref,
	refItem,
	vbAdd,
	vbEq,
	vbIs,
	vbTextCompare,
} from './index';

describe('helpers', () => {
	it('exports every library constant with its value', () => {
		const exported = constants as Record<string, unknown>;
		for (const c of LIBRARY_CONSTANTS) expect(exported[c.name], c.name).toBe(c.value);
	});

	it('exports a helper for every library function', () => {
		const exported = helpers as Record<string, unknown>;
		const missing = LIBRARY_FUNCTIONS.map((e) => libraryTsName(e.name)).filter(
			(name) => typeof exported[name] !== 'function',
		);
		// A JavaScript variable has no address: the translator reports these two.
		expect(missing).toEqual(['VarPtr', 'StrPtr']);
	});

	it('runs the file functions over the platform the helpers are configured with', () => {
		const h = helpers;
		expect(() => h.FileLen('a.txt')).toThrow(expect.objectContaining({ number: 445 }));
		configureHelpers({ platform: browserPlatform({ files: { files: { 'a.txt': 'abc' } } }) });
		try {
			expect(h.FileLen('a.txt')).toBe(3);
			expect(h.Dir('*.txt')).toBe('a.txt');
			expect(h.CurDir()).toBe('C:\\');
			h.Kill('a.txt');
			expect(h.Dir('*.txt')).toBe('');
		} finally {
			configureHelpers();
		}
	});

	it('names native arrays from ParamArray separately from typed VBA arrays and objects', () => {
		const nameRest = (...values: unknown[]) => TypeName(values);
		expect(nameRest()).toBe('Variant()');
		expect(nameRest('first', 2)).toBe('Variant()');
		expect(TypeName(newArray('Long', [0, 1]))).toBe('Long()');
		expect(TypeName(new Collection())).toBe('Collection');
	});

	it('compares object identity and raises 424 for non-object values on either side', () => {
		const a = new Collection();
		expect(vbIs(a, a)).toBe(true);
		expect(vbIs(a, new Collection())).toBe(false);
		expect(vbIs(null, null)).toBe(true);
		expect(vbIs(a, null)).toBe(false);
		for (const value of [5, undefined, Null, [], newArray('Long', [0, 1])]) {
			expect(() => vbIs(value, a)).toThrow(expect.objectContaining({ number: 424 }));
			expect(() => vbIs(a, value)).toThrow(expect.objectContaining({ number: 424 }));
		}
	});

	it('converts as VBA does', () => {
		expect(CInt(2.5)).toBe(2);
		expect(CInt(3.5)).toBe(4);
		expect(CStr(true)).toBe('True');
		expect(Format(1234.5, '#,##0.00')).toBe('1,234.50');
		expect(Mid('Hello', 2, 3)).toBe('ell');
		expect(InStr('abc', 'c')).toBe(3);
		expect(InStr(1, 'ABC', 'b', vbTextCompare)).toBe(2);
		expect(IntDiv(7, 2)).toBe(3);
		expect(vbAdd('1', 2)).toBe(3);
		expect(vbEq('a', 'A', vbTextCompare)).toBe(true);
		expect(vbEq(1, 2)).toBe(false);
		expect(Concat('a', 1, true)).toBe('a1True');
		expect(String(dateLit(2003, 1, 2))).toBe('1/2/2003');
	});

	it('preserves Null in all relational results but never treats it as a true condition', () => {
		const { vbEq, vbNe, vbLt, vbLe, vbGt, vbGe, isTrue } = helpers;
		for (const compare of [vbEq, vbNe, vbLt, vbLe, vbGt, vbGe]) {
			expect(compare(Null, 1)).toBe(Null);
			expect(compare(1, Null)).toBe(Null);
			expect(isTrue(compare(Null, Null))).toBe(false);
		}
		expect(vbLt(1, 2)).toBe(true);
		expect(vbLt(2, 1)).toBe(false);
		expect(isTrue(vbEq(1, 1))).toBe(true);
	});

	it('keeps VBA array bounds and resizes in place', () => {
		const a = newArray('Long', [1, 3]);
		a[1] = 2.5;
		a[3] = 7;
		expect(a[1]).toBe(2);
		expect([LBound(a), UBound(a)]).toEqual([1, 3]);
		expect(() => a[4]).toThrow(/Subscript out of range/);
		const d = newArray('String');
		ReDim(d, 2);
		d[2] = 'x';
		ReDimPreserve(d, 4);
		expect([UBound(d), d[2]]).toEqual([4, 'x']);
		Erase(d);
		expect(() => UBound(d)).toThrow();
		const m = newArray('Variant', [1, 2], [1, 2]);
		m[2][1] = 'b';
		expect(m[2][1]).toBe('b');
		expect(UBound(m, 2)).toBe(2);
		const c = copy(a);
		c[1] = 9;
		expect(a[1]).toBe(2);
		expect([...ArrayOf(1, 'x')]).toEqual([1, 'x']);
		expect(Join(Split('a,b,c', ','), '-')).toBe('a-b-c');
	});

	it('passes references', () => {
		const r = ref(1);
		r.value += 1;
		expect(r.value).toBe(2);
		const a = newArray('Long', 2);
		const e = refItem(a, 1);
		e.value = 5;
		expect(a[1]).toBe(5);
	});

	it('runs Err, Debug and Collection on the session', () => {
		const lines: string[] = [];
		configureHelpers({ debug: { print: (l) => lines.push(l) } });
		Debug.Print('a', 1, Debug.Zone, 'b');
		expect(lines).toEqual([`a 1 ${' '.repeat(10)}b`]);
		try {
			Err.Raise(1000, 'Src', 'boom');
		} catch (e) {
			Err.capture(e);
		}
		expect([Err.Number, Err.Description, Err.Source]).toEqual([1000, 'boom', 'Src']);
		Err.Clear();
		expect(Err.Number).toBe(0);
		const col = new Collection();
		col.Add(10, 'ten');
		col.Add(20);
		expect([col.Count, col.Item('TEN'), col.Item(2), [...col]]).toEqual([2, 10, 20, [10, 20]]);
		expect(TypeName(col)).toBe('Collection');
		configureHelpers();
	});
});
