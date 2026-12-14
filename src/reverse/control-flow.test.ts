import { expect, it } from 'vitest';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModule } from './index';
import { runVba } from './test-support/execute';

async function check(source: string, lines: string[]) {
	const m = { name: 'Flow', kind: 'standard' as const, source: 'Option Explicit\n' + source };
	const run = await translateAndRun([m], m.name, 'Main');
	expect(run.result.diagnostics).toEqual([]);
	expect(run.error).toBeNull();
	expect(run.printed).toEqual(lines);
	const file = run.result.modules[0]!;
	const back = reverseModule({ fileName: file.fileName, source: file.code });
	expect(back.diagnostics).toEqual([]);
	expect(await runVba([back], 'Main'), back.code).toEqual({ lines, error: null });
	return back.code;
}

it('keeps one exit before GoSub labels and restores a computed branch', async () => {
	const back = await check(
		`Function Pick(ByVal n As Long) As String
    Dim text As String
    On n GoSub First, SecondPart
    Pick = text & "."
    Exit Function
First:
    text = "A"
    Return
SecondPart:
    text = "B"
    Return
End Function
Sub Main()
    Debug.Print Pick(0) & Pick(1) & Pick(2) & Pick(3)
End Sub`,
		['.A.B..'],
	);
	expect(back).toContain('On n GoSub First, SecondPart');
	expect(back.match(/Exit Function/g)).toHaveLength(1);
});

it('retains early zero results and numeric tests and removes only redundant tail exits', async () => {
	const back = await check(
		`Function NextValue() As Long
    NextValue = 2
End Function
Function F(ByVal x As Long) As Long
    If x Then F = 0: Exit Function
    Select Case NextValue()
        Case 1 To 2: F = 3
        Case Else: F = 5
    End Select
End Function
Function G(ByVal n As Long) As Long
    Select Case n + 1
        Case 1 To 2: G = 7: Exit Function
    End Select
    G = 8
End Function
Sub Main()
    Debug.Print CStr(F(1)) & CStr(F(0)) & CStr(G(0)) & CStr(G(2))
End Sub`,
		['0378'],
	);
	expect(back).toContain('If x Then');
	expect(back).toMatch(/F = 0\s+Exit Function/);
	expect(back).toContain('Select Case NextValue()');
	expect(back.match(/Exit Function/g)).toHaveLength(2);
});

it('keeps an edited switch body when it is no longer just a computed GoSub', () => {
	const back = reverseModule({
		fileName: 'Flow.ts',
		source: `import { Debug, onBranch } from 'vba-to-js/helpers';
export function Main() {
    switch (onBranch(1)) {
        case 1: { Part(); Debug.Print('after'); break; }
    }
    function Part() { Debug.Print('called'); }
}`,
	});
	expect(back.diagnostics).toEqual([]);
	expect(back.code).toContain('GoSub Part');
	expect(back.code).toContain('Debug.Print "after"');
});
