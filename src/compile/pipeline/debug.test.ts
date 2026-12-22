import { describe, expect, it } from 'vitest';
import {
	compileProgram,
	type DebugCommand,
	type CompileOptions,
	type DebugPause,
	type HostEvent,
} from '../index';
import { EMPTY, hostClass, vLng } from 'vba-interpreter/runtime';

function project(source: string, options: Partial<CompileOptions> = {}) {
	return compileProgram({
		modules: [{ name: 'Module1', kind: 'standard', source }],
		...options,
	});
}

const nested = `Function Main() As Long
 Dim n As Long
 n = 1
 Bump n
 Bump n
 Main = n
End Function

Sub Bump(ByRef count As Long)
 count = count + 1
 count = count + 1
End Sub`;

describe('interactive interpreter', () => {
	it('steps at source statement boundaries, preserves ByRef and meters each step once', async () => {
		const reference = await project(nested).run('Main');
		const trace: DebugPause[] = [];
		const commands: DebugCommand[] = [
			'stepInto',
			'stepInto',
			'stepInto',
			'stepOut',
			'stepOver',
			'continue',
		];
		const p = project(nested, {
			debugger: {
				breakOnEntry: true,
				onPause: async (data) => {
					trace.push(data);
					return commands.shift() ?? 'stop';
				},
			},
		});
		expect(p.supportsDebugger).toBe(true);
		expect(await p.run('Main')).toEqual(reference);
		expect(reference).toMatchObject({ value: vLng(5) });
		expect(trace.map((s) => [s.reason, ...s.stack.map((f) => f.line)])).toEqual([
			['entry', 3],
			['step', 4],
			['step', 10, 4],
			['step', 11, 4],
			['step', 5],
			['step', 6],
		]);
		expect(trace[3]?.stack[0]).toEqual({
			module: 'Module1',
			procedure: 'Bump',
			line: 11,
			column: 2,
			locals: [{ name: 'count', vt: 3, value: 2 }],
		});
		expect(trace[3]?.stack[1]?.locals).toContainEqual({ name: 'n', vt: 3, value: 2 });
		expect(trace[2]?.stack[1]?.locals).toContainEqual({ name: 'n', vt: 3, value: 1 });
	});

	it('honours a deeper breakpoint during step over and resets control on a new run', async () => {
		const lines: number[] = [];
		const p = project(nested, {
			debugger: {
				breakpoints: [
					{ module: 'module1', line: 4 },
					{ module: 'MODULE1', line: 11 },
				],
				onPause: ({ stack }) => {
					const line = stack[0]?.line ?? 0;
					lines.push(line);
					return line === 4 ? 'stepOver' : 'stepOut';
				},
			},
		});
		for (let i = 0; i < 2; i++) expect(await p.run('Main')).toMatchObject({ value: vLng(5) });
		expect(lines).toEqual([4, 11, 5, 11, 6, 4, 11, 5, 11, 6]);
	});

	it('uses physical lines, skips labels and synthetic jumps and breaks on re-entry to a line', async () => {
		const lines: number[] = [];
		const p = project(
			`Function Main() As Long
 Dim i As Long
 For i = 1 To 3
90 Main=Main+1: Main=Main+1
 Next
End Function`,
			{
				debugger: {
					breakpoints: [2, 3, 4, 90].map((line) => ({ module: 'Module1', line })),
					onPause: ({ stack }) => {
						lines.push(stack[0]?.line ?? 0);
						return 'continue';
					},
				},
			},
		);
		expect(await p.run('Main')).toMatchObject({ value: vLng(6) });
		expect(lines).toEqual([3, 4, 4, 4]);
	});

	it('handles a host pause and an asynchronous resume without duplicate edit events', async () => {
		const trace: string[] = [];
		const events: HostEvent[] = [];
		let requested = false;
		const host = hostClass<null>({
			name: 'Worksheet',
			members: {
				Edit: {
					call: async () => {
						trace.push('edit');
						requested = true;
						events.push({ module: 'Sheet1', event: 'Change', args: [] });
						return EMPTY;
					},
				},
			},
		})(null);
		const p = compileProgram({
			modules: [
				{
					name: 'MainCode',
					kind: 'standard',
					source: 'Sub Main()\nHost.Edit\nDebug.Print "after"\nEnd Sub',
				},
				{
					name: 'Sheet1',
					kind: 'document',
					source: 'Private Sub Worksheet_Change()\nDebug.Print "changed"\nEnd Sub',
				},
			],
			globals: { Host: host },
			documentObjects: { Sheet1: host },
			session: { debug: { print: (line) => trace.push(line) } },
			takeHostEvents: () => {
				trace.push('drain');
				return events.splice(0);
			},
			debugger: {
				breakOnEntry: true,
				shouldPause: () => requested,
				onPause: async ({ stack, reason }) => {
					requested = false;
					trace.push(reason + ' ' + stack.map((f) => f.procedure).join(' '));
					return 'continue' as const;
				},
			},
		});
		expect(await p.run('Main')).toMatchObject({ status: 'completed' });
		expect(trace).toEqual([
			'entry Main',
			'edit',
			'drain',
			'pause Worksheet_Change Main',
			'changed',
			'after',
		]);
	});

	it('does not change Stop or Debug.Assert without the trusted opt-in', async () => {
		const source = `Function Main() As Long
 On Error Resume Next
 Debug.Assert True
 Debug.Assert Check(Main)
 Stop
 Main=Main+2
End Function
Function Check(ByRef count As Long) As Boolean
 count=count+1
End Function`;
		const pauses: string[] = [];
		const session = { debug: { print: () => {}, assertFailed: () => pauses.push('sink') } };
		expect(await project(source, { session }).run('Main')).toMatchObject({ status: 'stop' });
		expect(pauses).toEqual(['sink']);
		pauses.length = 0;
		const p = project(source, {
			session,
			debugger: {
				onPause: async ({ reason }) => {
					pauses.push(reason);
					return 'continue' as const;
				},
			},
		});
		expect(await p.run('Main')).toMatchObject({ value: vLng(3) });
		expect(pauses).toEqual(['sink', 'assert', 'stop']);
	});

	it('stops on request without getting trapped or executing the paused statement', async () => {
		const trace: string[] = [];
		const p = project('Sub Main()\nOn Error Resume Next\nDebug.Print 1\nDebug.Print 2\nEnd Sub', {
			session: { debug: { print: (line) => trace.push(line) } },
			debugger: { breakpoints: [{ module: 'Module1', line: 3 }], onPause: () => 'stop' },
		});
		expect(await p.run('Main')).toMatchObject({ status: 'stop' });
		expect(trace).toEqual([]);
	});

	it('does not swallow VBA errors or charge a statement twice after a pause', async () => {
		const source =
			'Sub Main()\nOn Error GoTo Oops\nErr.Raise 5\nExit Sub\nOops:\nErr.Raise 11\nEnd Sub';
		const expected = await project(source).run('Main');
		const p = project(source, {
			debugger: { breakOnEntry: true, onPause: async () => 'stepInto' as const },
		});
		expect(await p.run('Main')).toEqual(expected);
		expect(expected).toMatchObject({ status: 'runtime', error: { number: 11, line: 6 } });
	});
});

it('pauses inside a default member the runtime reads, without evaluating it twice', async () => {
	const trace: DebugPause[] = [];
	const printed: string[] = [];
	const p = compileProgram({
		modules: [
			{
				name: 'Code',
				kind: 'standard',
				source: 'Function Main() As Long\nDim o As New Probe\nMain=VarType(o)\nEnd Function',
			},
			{
				name: 'Probe',
				kind: 'class',
				source:
					'Public Property Get Value() As Long\nAttribute Value.VB_UserMemId = 0\nDebug.Print "once"\nValue=3\nEnd Property',
			},
		],
		session: { debug: { print: (line) => printed.push(line) } },
		debugger: {
			breakpoints: [{ module: 'Probe', line: 3 }],
			deferSynchronous: true,
			onPause: async (data) => {
				trace.push(data);
				return 'continue' as const;
			},
		},
	});
	expect(await p.run('Main')).toMatchObject({ value: vLng(3) });
	expect(printed).toEqual(['once']);
	expect(trace).toHaveLength(1);
	// The interpreter must defer this pause to Main; a compiled property can wait where it is.
	expect(trace[0]?.deferredFrom).toBeUndefined();
	expect(trace[0]?.stack.map((f) => f.procedure)).toEqual(['Value', 'Main']);
});
