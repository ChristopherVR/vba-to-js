// `Set` into a place declared `As Class` (or As Collection): error 13 for an object of another
// class, wherever the object goes.
import { describe, expect, it } from 'vitest';
import { runVba } from '../test-support/run-vba';

const CLASSES = [
	{
		name: 'Animal',
		kind: 'class' as const,
		source: 'Public Function Speak() As String\nSpeak = "animal"\nEnd Function',
	},
	{
		name: 'Dog',
		kind: 'class' as const,
		source: `Implements Animal
Private Function Animal_Speak() As String
Animal_Speak = "woof"
End Function
Public Function Speak() As String
Speak = "dog"
End Function`,
	},
];

const run = (body: string) =>
	runVba([
		{
			name: 'M',
			kind: 'standard',
			source: `Type Box
	A As Animal
	C As Collection
End Type
Sub Take(ByVal x As Animal)
Debug.Print x.Speak
End Sub
Sub Main()
Dim a As Animal, d As Dog, r(2) As Animal, b As Box, k As Collection, o As Object, c As New Collection
${body}
End Sub`,
		},
		...CLASSES,
	]);

describe('Set checks the class of the object', () => {
	it.each(['Set a = o', 'Set r(1) = o', 'Set b.A = o', 'Take o', 'For Each a In c: Next'])(
		'%s',
		async (statement) => {
			const good = await run(`Set o = New Dog: c.Add o: ${statement}`);
			expect(good.result.error).toBeUndefined();
			const bad = await run(`Set o = New Collection: c.Add o: ${statement}`);
			expect(bad.result.error?.number).toBe(13);
		},
	);
	it.each(['Set k = o', 'Set b.C = o'])('%s', async (statement) => {
		const good = await run(`Set o = c: ${statement}: Set o = Nothing: ${statement}`);
		expect(good.result.error).toBeUndefined();
		const bad = await run(`Set o = New Dog: ${statement}`);
		expect(bad.result.error?.number).toBe(13);
	});
});
