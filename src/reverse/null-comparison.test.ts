import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('preserves relational values and the nullable conditions of Select Case when reversing', () => {
	const source = `Option Explicit
Public Function Classify(ByVal subject As Variant) As String
    If subject = 1 Then
        Classify = "one"
        Exit Function
    End If
    Select Case CVar(subject)
        Case 2, 4 To 6
            Classify = "selected"
        Case Is > 10
            Classify = "large"
        Case Else
            Classify = "other"
    End Select
End Function
Public Function Equality(ByVal left As Variant, ByVal right As Variant) As Variant
    Equality = left = right
End Function
Public Function Matches(ByVal subject As Variant, ByVal pattern As Variant) As Variant
    If subject Like pattern Then
        Matches = True
        Exit Function
    End If
    Matches = subject Like pattern
End Function`;
	const translated = translateModules([{ name: 'Compare', kind: 'standard', source }]);
	expect(translated.diagnostics).toEqual([]);
	const file = translated.modules[0];
	if (!file) throw new Error('Expected a translation');
	expect(file.code).toContain("isTrue(vbEq(subject, 1, 'literal'))");
	expect(file.code).toContain("isTrue(vbGe(selected, 4, 'literal'))");
	expect(file.code).not.toContain('isTrue(vbEq(left, right))');
	expect(file.code).toContain('isTrue(Like(subject, pattern))');

	const reversed = reverseModules([{ fileName: file.fileName, source: file.code }]);
	expect(reversed.diagnostics).toEqual([]);
	const vba = reversed.modules[0]?.code;
	expect(vba).toContain('If subject = 1 Then');
	expect(vba).toContain('Select Case CVar(subject)');
	expect(vba).toContain('Case 2, 4 To 6');
	expect(vba).toContain('Case Is > 10');
	expect(vba).toContain('Equality = left = right');
	expect(vba).toContain('If subject Like pattern Then');
	expect(vba).toContain('Matches = subject Like pattern');
});
