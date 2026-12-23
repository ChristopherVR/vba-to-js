// `End` with the options of combinations-1 to combinations-4 (`test-support/combinations.ts`).
import { describe, expect, it } from 'vitest';
import type { VbaModuleInput } from '../front/project';
import { runVba } from '../compile/test-support/run-vba';
import { exact, stepping } from './test-support/combinations';

describe('End with counted objects and forms', () => {
	const trace: VbaModuleInput = {
		name: 'Trace',
		kind: 'class',
		source:
			'Public Tag As String\nPrivate Sub Class_Terminate()\nDebug.Print "bye " & Tag\nEnd Sub',
	};
	const deep = `Private Sub Deep(ByVal n As Long)
Dim t As New Trace
t.Tag = CStr(n)
If n = 0 Then End
Deep n - 1
Debug.Print "not here"
End Sub
Sub Main()
On Error Resume Next
Deep 3
Debug.Print "not here"
End Sub`;
	const closing = `Private kept As Trace
Sub Main()
Dim t As New Trace
Set kept = t
On Error Resume Next
Unload Dialog
Debug.Print "not here"
End Sub`;
	const dialog: VbaModuleInput = {
		name: 'Dialog',
		kind: 'form',
		source: `Private Sub UserForm_QueryClose(Cancel As Integer, CloseMode As Integer)
Dim u As New Trace
u.Tag = "u"
Debug.Print "query"
End
End Sub
Private Sub UserForm_Terminate()
Debug.Print "form"
End Sub`,
	};
	const projects: [string, VbaModuleInput[], string[]][] = [
		['in nested calls', [{ name: 'M', kind: 'standard', source: deep }, trace], []],
		['in a handler', [{ name: 'M', kind: 'standard', source: closing }, dialog, trace], ['query']],
	];
	it.each(projects)('ends %s without a Terminate', async (_name, modules, prints) => {
		for (const options of [{}, { debugger: stepping }]) {
			const compiled = await runVba(modules, 'Main', options);
			expect(compiled.output).toEqual(prints);
		}
		for (const async of [false, true]) {
			const [run, again] = await exact({ modules }, async);
			expect(run.printed).toEqual(prints);
			expect(String(run.error)).toContain('VbaAbort');
			expect(again.output).toEqual(prints);
		}
	});
});
