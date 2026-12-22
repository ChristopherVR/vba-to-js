import { describe, expect, it } from 'vitest';
import { parseModule } from 'vba-interpreter/lang';
import { hostClass, vInt, vStr, type Value } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions } from './compile';

const item = hostClass<{ label: Value }>({
	name: 'Item',
	members: {
		Label: {
			get: (record) => record.label,
			let: (record, _args, value) => {
				record.label = value;
			},
		},
	},
});

const make = () => item({ label: vStr('') });
const dataStructs = { 'sample.data.Item': make };
const sourceModule = (source: string, basic = true) => ({
	name: 'MainModule',
	kind: 'standard' as const,
	source,
	basic,
});
function program(source: string, options: Partial<CompileOptions> = {}) {
	return compileProgram({ modules: [sourceModule(source)], dataStructs, ...options });
}

describe('Basic data structure registration', () => {
	it('creates separate objects for declarations, elements and New expressions', async () => {
		let calls = 0;
		const p = program(
			`Option Explicit
Dim globalItem As New Sample.Data.Item
Function Main()
 Dim selected As Object
 Dim items(1) As New SAMPLE.data.Item
 Dim localItem As New sample.data.Item
 selected = New sample.data.Item
 selected.Label = "1"
 items(1).Label = "2"
 items(0).Label = "3"
 localItem.Label = "4"
 globalItem.Label = "5"
 Main = selected.Label & items(1).Label & items(0).Label & localItem.Label & globalItem.Label
End Function`,
			{
				dataStructs: {
					'sample.Data.item': () => {
						calls++;
						return make();
					},
				},
			},
		);
		expect(p.diagnostics).toEqual([]);
		expect(calls).toBe(0);
		expect((await p.run('Main')).value).toEqual(vStr('12345'));
		expect(calls).toBe(5);
	});

	it('looks up only exact registered qualified names in opted-in modules', async () => {
		const source = 'Function Main() As Object\n Set Main = New sample.data.Item\nEnd Function';
		const p = program('', {
			modules: [sourceModule(source), { ...sourceModule(source, false), name: 'Ordinary' }],
		});
		expect((await p.run('MainModule.Main')).value?.vt).toBe(9);
		expect(await p.run('Ordinary.Main')).toMatchObject({ ok: false, error: { number: 429 } });
	});

	it.each([
		'Item',
		'other.data.Item',
		'sample.Item',
		'other.Collection',
		'other.Widget',
		'[sample.data.Item]',
	])('rejects unregistered %s', async (name) => {
		const source = 'Function Main() As Object\n Main = New ' + name + '\nEnd Function';
		const p = program(source, {
			modules: [sourceModule(source), { name: 'Widget', kind: 'class', source: '' }],
		});
		expect(await p.run('Main')).toMatchObject({ ok: false, error: { number: 429 } });
	});

	it('does not expose registered types through CreateObject', async () => {
		const p = program(
			'Function Main() As Object\n Main = CreateObject("sample.data.Item")\nEnd Function',
		);
		expect(await p.run('Main')).toMatchObject({ ok: false, error: { number: 429 } });
	});

	it('checks the construction count per run, including elements and nested calls', async () => {
		const p = program(
			`Function Make()
 Make = New sample.data.Item
End Function
Function Main()
 Dim a(3) As New sample.data.Item
 a(1).Label = "first"
 Dim b
 b = Make()
 a(2).Label = "over"
End Function
Function One()
 Dim a As New sample.data.Item
 a.Label = 7
 One = a.Label
End Function`,
			{ maxDataStructs: 2 },
		);
		expect(await p.run('Main')).toMatchObject({ ok: false, error: { number: 7 } });
		expect((await p.run('One')).value).toEqual(vInt(7));
	});

	it('checks host configuration and rejects reused instances', async () => {
		expect(() => program('', { maxDataStructs: -1 })).toThrow(RangeError);
		expect(() => program('', { dataStructs: { 'a.name': make, 'A.Name': make } })).toThrow(
			TypeError,
		);
		expect(() => program('', { dataStructs: { 'a..name': make } })).toThrow(TypeError);
		expect(() => program('', { dataStructs: { ['a'.repeat(256)]: make } })).toThrow(RangeError);
		const many = Object.fromEntries(Array.from({ length: 257 }, (_, i) => ['data.Item' + i, make]));
		expect(() => program('', { dataStructs: many })).toThrow(RangeError);
		const shared = make();
		const p = program(
			'Sub Main()\n Dim a, b\n a = New sample.data.Item\n b = New sample.data.Item\nEnd Sub',
			{ dataStructs: { 'sample.data.Item': () => shared } },
		);
		expect(await p.run('Main')).toMatchObject({ ok: false, error: { number: 429 } });
	});
});

describe('Option Compatible', () => {
	it('allows omitted New for registered types, project classes and collections', async () => {
		const source = `Option Compatible
Option VBASupport 0
Option Explicit
Dim a As sample.data.Item
Function Main() As String
 Dim things(1) As sample.data.Item
 Dim w As Widget
 Dim names As Collection
 Dim unset As Object
 a.Label = "a"
 things(1).Label = "b"
 w.Title = "c"
 names.Add "d"
 If unset Is Nothing Then Main = a.Label & things(1).Label & w.Title & names.Item(1)
End Function`;
		const p = program(source, {
			modules: [
				sourceModule(source),
				{ name: 'Widget', kind: 'class', source: 'Public Title As String' },
			],
		});
		expect(p.diagnostics).toEqual([]);
		expect((await p.run('Main')).value).toEqual(vStr('abcd'));
	});

	it('keeps an ordinary As declaration uninitialised without Compatible', async () => {
		const p = program('Function Main()\n Dim x As sample.data.Item\n Main = x.Label\nEnd Function');
		expect(await p.run('Main')).toMatchObject({ ok: false, error: { number: 91 } });
	});

	it('uses named optional arguments, defaults and Latin-1 names', async () => {
		const p = program(`Option Compatible
Function Label(Optional head As String = "A", Optional tail As String = "B") As String
 Label = head & tail
End Function
Function Main()
 Dim café As String
 café = Label(tail:="C")
 Main = café
End Function`);
		expect(p.diagnostics).toEqual([]);
		expect((await p.run('Main')).value).toEqual(vStr('AC'));
	});

	it.each([
		'Option Compatible 1',
		'Option Compatible\nOption Compatible',
		'Dim x\nOption Compatible',
		'Option Compatible: Option Explicit',
	])('rejects %j', (header) => {
		expect(parseModule(header, { basic: true }).diagnostics.length).toBeGreaterThan(0);
	});
	it('does not alter the VBA parser default', () => {
		expect(parseModule('Option Compatible').diagnostics.length).toBeGreaterThan(0);
		expect(parseModule('Option Compatible', { basic: true }).module.basicCompatible).toBe(true);
	});
});
