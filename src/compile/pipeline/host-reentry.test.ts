// A program awaits its own asynchronous procedures. That is not a wait on the host: a host member
// it calls next may run a macro (which joins the run) and queue document events, whether or not
// something waited before. A debugger that answers at once makes such an await at every pause.
import { describe, expect, it } from 'vitest';
import { EMPTY, hostClass, vLng } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions, type HostEvent, type HostedProgram } from '../index';

/** `Quiet` may wait, for all the compiler knows, but answers at once. */
const WORK = 'Quiet\nHost.Back\nHost.Edit\nDebug.Print "work"';
const cls = (name: string, source: string) => ({ name, kind: 'class' as const, source });
const CLASSES: CompileOptions['modules'] = [
	cls(
		'K',
		`Implements I
Sub M()
${WORK}
End Sub
Property Get G() As Long
Attribute G.VB_UserMemId = 0
${WORK}
End Property
Property Let G(ByVal v As Long)
${WORK}
End Property
Private Sub I_Z()
${WORK}
End Sub`,
	),
	cls('I', 'Sub Z()\nEnd Sub'),
	cls('Src', 'Event Ev()\nSub Fire()\nRaiseEvent Ev\nEnd Sub'),
	cls(
		'L',
		`Private WithEvents x As Src\nSub Go()\nSet x = New Src\nx.Fire\nEnd Sub\nPrivate Sub x_Ev()\n${WORK}\nEnd Sub`,
	),
	cls('N', `Private Sub Class_Initialize()\n${WORK}\nEnd Sub`),
];

const LATE = 'Dim o As Object\nSet o = New K\n';
const CALLS: [name: string, main: string][] = [
	['a procedure', WORK],
	['a method', 'Dim k As New K\nk.M'],
	['a late-bound method', `${LATE}o.M`],
	['a late-bound Property Get', `${LATE}Dim v\nv = o.G`],
	['a late-bound Property Let', `${LATE}o.G = 5`],
	['a default member', `${LATE}Dim v\nv = o`],
	['an interface member', 'Dim i As I\nSet i = New K\ni.Z'],
	['an event handler', 'Dim l As New L\nl.Go'],
	['Class_Initialize', 'Dim n As Object\nSet n = New N'],
];

const BUILDS: [name: string, options: Partial<CompileOptions>][] = [
	['an ordinary build', {}],
	[
		'a debug build that is not debugged',
		{ debugger: { settings: () => undefined, onPause: () => 'continue' } },
	],
	[
		'a debugger that answers at once',
		{ debugger: { breakOnEntry: true, onPause: () => 'stepInto' } },
	],
	[
		'a debugger that answers later',
		{ debugger: { breakOnEntry: true, onPause: async () => 'stepInto' as const } },
	],
];

async function printed(main: string, options: Partial<CompileOptions>): Promise<string[]> {
	const lines: string[] = [];
	const events: HostEvent[] = [];
	let program: HostedProgram | undefined;
	const host = hostClass<null>({
		name: 'Worksheet',
		members: {
			Nop: { call: () => EMPTY },
			Back: {
				call: async () => {
					await program?.run('Macro');
					return EMPTY;
				},
			},
			Edit: {
				call: async () => {
					events.push({ module: 'Sheet1', event: 'Change', args: [vLng(1)] });
					return EMPTY;
				},
			},
		},
	})(null);
	program = compileProgram({
		modules: [
			{
				name: 'M',
				kind: 'standard',
				source: `Sub Main()\n${main}\nEnd Sub\nSub Quiet()\nHost.Nop\nEnd Sub\nSub Macro()\nDebug.Print "macro"\nEnd Sub`,
			},
			{
				name: 'Sheet1',
				kind: 'document',
				source: 'Private Sub Worksheet_Change(ByVal n As Long)\nDebug.Print "event"\nEnd Sub',
			},
			...CLASSES,
		],
		globals: { Host: host },
		documentObjects: { Sheet1: host },
		session: { debug: { print: (line) => lines.push(line) } },
		takeHostEvents: () => events.splice(0),
		...options,
	});
	expect(await program.run('Main')).toMatchObject({ status: 'completed' });
	return lines;
}

describe.each(BUILDS)('a host called after the program awaited itself, in %s', (_, options) => {
	it.each(CALLS)('runs macros and events from %s', async (_name, main) => {
		expect(await printed(main, options)).toEqual(['macro', 'event', 'work']);
	});
});

it('leaves an object that a nested run returns to the host alive', async () => {
	const printed: string[] = [];
	const go = () => {
		void program.run('Made', [vLng(4)]).then((r) => printed.push(`given ${r.status}`));
		return vLng(0);
	};
	const program: HostedProgram = compileProgram({
		modules: [
			{
				name: 'M',
				kind: 'standard',
				source:
					'Sub Main()\nHost.Go\nDebug.Print "after"\nEnd Sub\nFunction Made(n) As Item\nSet Made = New Item\nMade.N = n\nEnd Function',
			},
			{
				name: 'Item',
				kind: 'class',
				source: 'Public N\nPrivate Sub Class_Terminate()\nDebug.Print "bye" & N\nEnd Sub',
			},
		],
		globals: {
			Host: hostClass<null>({ name: 'Host', members: { Go: { call: go } } })(null),
		},
		session: { debug: { print: (line) => void printed.push(line) } },
	});
	expect((await program.run('Main')).status).toBe('completed');
	expect(printed).toEqual(['after', 'given completed']);
});
