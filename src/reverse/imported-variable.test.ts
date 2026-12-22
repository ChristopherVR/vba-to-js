import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('writes Set for an object of another module', () => {
	const translated = translateModules([
		{ name: 'Store', kind: 'standard', source: 'Public Kept As Variant\nPublic List(2) As Item\n' },
		{ name: 'Item', kind: 'class', source: 'Public Next1 As Item\n' },
		{
			name: 'Use',
			kind: 'standard',
			source: `Sub Main()
    Set Kept = List(1)
    Set Kept = List(1).Next1
End Sub
`,
		},
	]);
	const back = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	const code = back.modules.find((m) => m.name === 'Use')?.code.replaceAll('\r', '');
	expect(code).toContain('Set Kept = List(1)\n');
	expect(code).toContain('Set Kept = List(1).Next1\n');
});

it('writes Set for a field read in a With block of a state machine', () => {
	const source = `Sub Main()
    On Error GoTo Failed
Again:
    With List(1)
        Set Last = .Held
        Set Kept = .Held
        With .Inner(0)
            Set Kept = .Held
        End With
    End With
    With Single1
        Set Kept = .Held
    End With
    If Last Is Nothing Then GoTo Again
    Exit Sub
Failed:
    Resume Next
End Sub
`;
	const translated = translateModules([
		{
			name: 'Store',
			kind: 'standard',
			source: `Public Type Part
    Held As Item
End Type
Public Type Whole
    Held As Item
    Inner(2) As Part
End Type
Public Kept As Variant
Public Last As Item
Public List(2) As Whole
Public Single1 As Part
`,
		},
		{ name: 'Item', kind: 'class', source: 'Public Tag As String\n' },
		{ name: 'Use', kind: 'standard', source },
	]);
	const back = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	const code = back.modules.find((m) => m.name === 'Use')?.code ?? '';
	expect(code.match(/Set (Kept|Last) = \.Held/g)).toHaveLength(4);
});
