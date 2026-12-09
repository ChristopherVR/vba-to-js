import { expect, it } from 'vitest';
import { compileProgram } from '../compile/index';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';

const input = {
	name: 'CaseRange',
	kind: 'standard',
	source: `Option Explicit
Private calls As String

Private Function Subject() As Long
    calls = calls & "s"
    Subject = 1
End Function

Private Function Mark(ByVal n As Long) As Long
    calls = calls & CStr(n)
    Mark = n
End Function

Public Sub Main()
    Select Case Subject()
        Case Mark(2) To Mark(3), Mark(1), Mark(9)
            Debug.Print calls
        Case Else
            Debug.Print "unexpected"
    End Select
    calls = ""
    Select Case Subject()
        Case Mark(1) To Mark(3), Mark(9)
            Debug.Print calls
    End Select
    calls = ""
    Dim fixedSubject As Long
    fixedSubject = 1
    Select Case fixedSubject
        Case Mark(1) To Mark(3), Mark(9)
            Debug.Print calls
    End Select
End Sub`,
} as const;
const expected = ['s231', 's13', '13'];

async function runCompiled(source: string) {
	const printed: string[] = [];
	const p = compileProgram({
		modules: [{ ...input, source }],
		session: { debug: { print: (line) => printed.push(line) } },
	});
	expect(await p.run('Main')).toMatchObject({ ok: true, status: 'completed' });
	return printed;
}

it('runs both Case range comparisons in order in compiled JavaScript', async () => {
	expect(await runCompiled(input.source)).toEqual(expected);
});

it('runs both Case range comparisons in readable TypeScript and reverses the range', async () => {
	const { result, printed, error } = await translateAndRun([input], input.name, 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed).toEqual(expected);

	const reversed = reverseModules(
		result.modules.map((file) => ({ fileName: file.fileName, source: file.code })),
	);
	expect(reversed.diagnostics).toEqual([]);
	const source = reversed.modules[0]?.code ?? '';
	expect(source).toContain('Case Mark(2) To Mark(3), Mark(1), Mark(9)');
	expect(source).toContain('Case Mark(1) To Mark(3), Mark(9)');
	expect(source).toContain('Select Case fixedSubject');
	expect(await runCompiled(source)).toEqual(expected);
});
