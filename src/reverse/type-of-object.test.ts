import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('keeps TypeOf Object distinct from a TypeName string comparison', () => {
	const source = `Option Explicit
Private Type Sample
    Count As Long
End Type
Function Check(ByVal value As Variant) As Boolean
    Check = Not TypeOf value Is Object
End Function
Function CheckRecord() As Boolean
    Dim value As Sample
    CheckRecord = TypeOf value Is Object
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
	expect(vba).toContain('CheckRecord = TypeOf value Is Object');
	expect(vba).toContain('LabelIsObject = TypeName(value) = "Object"');
});
