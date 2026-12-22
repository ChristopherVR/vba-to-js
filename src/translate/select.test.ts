import { expect, it } from 'vitest';
import { runVba } from '../compile/test-support/run-vba';
import { translateAndRun } from './test-support/run';

it.each(['Mutate(), 2', 'Mutate()', 'Is < Mutate()'])(
	'uses the original selector after Case %s mutates it',
	async (first) => {
		const source = `Option Explicit
Private selector As Long
Function Mutate() As Long
    selector = 2
    Mutate = 0
End Function
Sub Main()
    selector = 1
    Select Case selector
        Case ${first}
            Debug.Print "wrong branch"
        Case 2
            Debug.Print "later wrong branch"
        Case 1
            Debug.Print "saved selector"
    End Select
    Debug.Print selector
End Sub`;
		const compiled = await runVba(source);
		const translated = await translateAndRun(
			[{ name: 'Selection', kind: 'standard', source }],
			'Selection',
			'Main',
		);
		expect(compiled.diagnostics).toEqual([]);
		expect(translated.result.diagnostics).toEqual([]);
		expect(translated.error).toBeNull();
		expect(compiled.output).toEqual(['saved selector', ' 2 ']);
		expect(translated.printed).toEqual(compiled.output);
	},
);
