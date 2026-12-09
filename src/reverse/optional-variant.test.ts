import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('restores Optional Variant defaults and omitted argument slots', () => {
	const source = `Option Explicit
Function Describe(Optional ByVal v As Variant, Optional ByVal w As Variant = 7) As String
    Describe = CStr(IsMissing(v)) & "|" & CStr(IsEmpty(w))
End Function
Function Poke(Optional ByRef v As Variant) As Boolean
    Poke = IsMissing(v)
    v = 2
End Function
Function Rest(ParamArray values() As Variant) As String
    Rest = Describe(values(0), values(1))
End Function
Public Sub Main()
    Dim v As Variant
    Debug.Print Describe(, Empty)
    Debug.Print Poke(v), Poke()
    Debug.Print Rest(, Empty)
End Sub`;
	const translated = translateModules([{ name: 'Options', kind: 'standard', source }]);
	expect(translated.diagnostics).toEqual([]);
	const file = translated.modules[0];
	if (!file) throw new Error('Expected a translation');
	const reversed = reverseModules([{ fileName: file.fileName, source: file.code }]);
	expect(reversed.diagnostics).toEqual([]);
	const vba = reversed.modules[0]?.code;
	expect(vba).toContain('Optional ByVal v As Variant, Optional ByVal w As Variant = 7');
	expect(vba).toContain('Optional ByRef v As Variant');
	expect(vba).toContain('Describe(, Empty)');
	expect(vba).toContain('Rest(, Empty)');
	expect(vba).not.toMatch(/unwrapOptionalValue|optionalValue|= Missing/);
});
