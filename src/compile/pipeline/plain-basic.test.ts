import { expect, it } from 'vitest';
import { hostClass, vObj, vStr, type Value } from 'vba-interpreter/runtime';
import { runVba } from '../test-support/run-vba';

function fixture(source: string, globalObject = false) {
	const writes: Value[] = [];
	const doc = hostClass<null>({
		name: 'Doc',
		defaultMember: 'Value',
		members: {
			Value: {
				get: () => vStr('default'),
				let: (_s, _args, value) => {
					writes.push(value);
				},
			},
			Title: { get: async () => vStr('Report') },
			Caption: {
				let: (_s, _args, value) => {
					writes.push(value);
				},
			},
			Link: {
				set: (_s, _args, value) => {
					writes.push(value);
				},
			},
		},
	})(null);
	const options = { globals: { ThisComponent: doc }, ...(globalObject && { globalObject: doc }) };
	const run = () =>
		runVba(
			[
				{ name: 'Plain', kind: 'standard', source, basic: true },
				{
					name: 'Legacy',
					kind: 'standard',
					source: 'Function ValueOfDoc()\n ValueOfDoc = ThisComponent\nEnd Function',
				},
			],
			'Main',
			options,
		);
	return { run, doc, writes };
}

it('keeps Basic references in function results, ByRef and module variables alongside VBA default reads', async () => {
	const { run, writes } = fixture(`Option VBASupport 0
Option Explicit
Dim current As Object
Function DocRef()
    DocRef = ThisComponent
End Function
Sub Fill(ByRef v As Object)
    v = DocRef()
End Sub
Function Main() As String
    Dim tmp As Variant, old As Variant
    Fill current
    Let current = "written"
    tmp = current
    Let old = tmp
    Main = tmp.Title & ":" & old & ":" & ValueOfDoc()
End Function`);
	const { result, diagnostics } = await run();
	expect(diagnostics).toEqual([]);
	expect(result.value).toEqual(vStr('Report:default:default'));
	expect(writes).toEqual([vStr('written')]);
});

it('keeps host Set and Let ahead of implicit local fallback in Basic', async () => {
	const { run, doc, writes } = fixture(
		`Function Main()
    tmp = ThisComponent
    Link = tmp
    Caption = tmp.Title
    tmp = Nothing
    If tmp Is Nothing Then Let tmp = ThisComponent
    Main = tmp
End Function`,
		true,
	);
	const { result, diagnostics } = await run();
	expect(diagnostics).toEqual([]);
	expect(result.value).toEqual(vStr('default'));
	expect(writes).toEqual([vObj(doc), vStr('Report')]);
});

it('keeps references in Basic records and arrays, including Variant-held arrays', async () => {
	const { run } = fixture(`Private Type Pair
    Ref As Object
    Other As Variant
End Type
Function Main()
    Dim p As Pair, a(0) As Object, b(0) As Variant, v As Variant
    p.Ref = ThisComponent
    p.Other = p.Ref
    a(0) = p.Other
    b(0) = a(0)
    v = Array(1)
    v(0) = b(0)
    Let b(0) = ThisComponent
    Main = v(0).Title & ":" & b(0)
End Function`);
	const { result, diagnostics } = await run();
	expect(diagnostics).toEqual([]);
	expect(result.value).toEqual(vStr('Report:default'));
});

it('copies arrays and indexes an implicit local behind a host object without reading defaults', async () => {
	const { run } = fixture(
		`Function Main()
    Dim original As Variant
    original = Array("before")
    tmp = original
    tmp(0) = ThisComponent
    Main = tmp(0).Title & ":" & original(0)
End Function`,
		true,
	);
	const { result, diagnostics } = await run();
	expect(diagnostics).toEqual([]);
	expect(result.value).toEqual(vStr('Report:before'));
});

it.each(['Dim x As Object\n x', 'Dim x(0) As Object\n x(0)'])(
	'checks Basic object storage for %s',
	async (target) => {
		const { run } = fixture(`Sub Main()\n ${target} = 1\nEnd Sub`);
		expect((await run()).result).toMatchObject({ ok: false, error: { number: 424 } });
	},
);
