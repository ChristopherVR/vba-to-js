// The programs of `__parity__` with the options that change how code is written or run, together:
// exact numbers in synchronous and asynchronous translations, and a debug build that steps through
// every statement. None of them changes what a program prints.
import { describe, expect, it } from 'vitest';
import type { VbaModuleInput } from '../front/project';
import { runVba } from '../compile/test-support/run-vba';
import { reverseModules } from '../reverse/index';
import { filesFor, outcome, PROGRAMS } from './test-support/programs';
import { translateAndRun } from './test-support/run';

interface Tested {
	readonly name?: string;
	readonly modules: readonly VbaModuleInput[];
}

/** Runs `modules` with exact numbers, and the VBA they translate back to. */
async function exact({ name = '', modules }: Tested, async: boolean) {
	const options = { async, exactNumbers: async ? ('string' as const) : ('bigint' as const) };
	const run = await translateAndRun(modules, 'M', 'Main', {}, filesFor({ name }), options);
	const back = reverseModules(
		run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	const again = await runVba(
		back.modules.map((m) => ({ name: m.name, kind: m.kind, source: m.code })),
		'Main',
		{ session: filesFor({ name }) },
	);
	return [run, again] as const;
}

const stepping = { breakOnEntry: true, onPause: () => Promise.resolve('stepInto' as const) };

describe('options together', () => {
	it.each(PROGRAMS.map((p) => [p.name, p] as const))('%s', async (_name, p) => {
		const stepped = await runVba(p.modules, 'Main', {
			debugger: stepping,
			session: filesFor(p),
		});
		expect(outcome(stepped.output, stepped.result.error)).toBe(p.prints);
		for (const async of [false, true]) {
			const [run, again] = await exact(p, async);
			expect(outcome(run.printed, run.error)).toBe(p.prints);
			expect(outcome(again.output, again.result.error)).toBe(p.prints);
		}
	});
});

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
