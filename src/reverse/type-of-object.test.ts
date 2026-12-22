import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

it('keeps TypeOf Object distinct from a TypeName string comparison', () => {
	const source = `Option Explicit
Function Check(ByVal value As Variant) As Boolean
    Check = Not TypeOf value Is Object
End Function
Function CheckClass(ByVal value As Collection) As Boolean
    CheckClass = TypeOf value Is Object
End Function
Function LabelIsObject(ByVal value As Variant) As Boolean
    LabelIsObject = TypeName(value) = "Object"
End Function`;
	const translation = translateModules([{ name: 'Kinds', kind: 'standard', source }]);
	expect(translation.diagnostics).toEqual([]);
	const file = translation.modules[0];
	if (!file) throw new Error('Expected a translation');
	const reversed = reverseModules([{ fileName: file.fileName, source: file.code }]);
	expect(reversed.diagnostics).toEqual([]);
	const vba = reversed.modules[0]?.code;
	expect(vba).toContain('Check = Not TypeOf value Is Object');
	expect(vba).toContain('CheckClass = TypeOf value Is Object');
	expect(vba).toContain('LabelIsObject = TypeName(value) = "Object"');
});

it('reports TypeOf of a record, as the VBA editor does', () => {
	const source = `Private Type Sample
    Count As Long
End Type
Function CheckRecord() As Boolean
    Dim value As Sample
    CheckRecord = TypeOf value Is Object
End Function`;
	const { diagnostics } = translateModules([{ name: 'Kinds', kind: 'standard', source }]);
	expect(diagnostics.map((d) => `${d.span?.start.line} ${d.message}`)).toEqual(['6 Type mismatch']);
});

it('keeps named TypeOf tests distinct from case-sensitive TypeName text and Nothing', async () => {
	const source = `Option Explicit
Option Compare Binary
Public Sub Main()
    Dim value As Collection, missing As Object
    Set value = New Collection
    Debug.Print CStr(TypeName(value) = "Collection")
    Debug.Print CStr(TypeName(value) = "COLLECTION")
    Debug.Print CStr(TypeOf value Is Collection)
    Debug.Print CStr(TypeName(missing) = "Collection")
    On Error Resume Next
    Debug.Print CStr(TypeOf missing Is Collection)
    Debug.Print CStr(Err.Number)
End Sub`;
	const modules = [{ name: 'Kinds', kind: 'standard', source }] as const;
	const expected = { lines: ['True', 'False', 'True', 'False', '91'], error: null };
	expect(
		await runVba(
			modules.map((m) => ({
				name: m.name,
				kind: m.kind,
				fileName: 'Kinds.bas',
				code: m.source,
				diagnostics: [],
			})),
			'Main',
		),
	).toEqual(expected);
	const translated = translateModules(modules);
	expect(translated.diagnostics).toEqual([]);
	const reversed = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(reversed.diagnostics).toEqual([]);
	expect(await runVba(reversed.modules, 'Main')).toEqual(expected);
	expect(reversed.modules[0]?.code).toContain('TypeName(value) = "COLLECTION"');
	expect(reversed.modules[0]?.code).toContain('TypeOf value Is Collection');
});
