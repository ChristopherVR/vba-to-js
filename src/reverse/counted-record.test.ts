import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('reads the records of a class back where references are counted', () => {
	const keeper = `Private Type Pair
    Name As String
    Held As Keeper
End Type
Private p As Pair
Public Property Get Name() As String
    Name = p.Name
End Property
Private Sub Class_Terminate()
    Debug.Print p.Name
End Sub
`;
	const translated = translateModules([
		{ name: 'Keeper', kind: 'class', source: keeper },
		{
			name: 'M',
			kind: 'standard',
			source: `Sub Main()
    Dim k As New Keeper
    Debug.Print k.Name
End Sub
`,
		},
	]);
	expect(translated.modules[0]?.code).toContain('countedRecord(');
	const back = reverseModules(
		translated.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(back.diagnostics).toEqual([]);
	expect(back.modules[0]?.kind).toBe('class');
	expect(back.modules[0]?.code).toMatch(
		/Private Type Pair\s+Name As String\s+Held As Keeper\s+End Type/,
	);
	expect(back.modules[0]?.code).not.toMatch(/counted|newPair/);
});
