import { expect, it } from 'vitest';
import { compileProgram, type DebugRunSettings, type DebugPause } from '../index';
import { hostClass, vLng } from 'vba-interpreter/runtime';

const modules = [
	{
		name: 'Shared',
		kind: 'standard' as const,
		source: `Private total As Long
Function Main() As Long
 Bump
 Main=total
End Function
Sub Bump()
 total=total+1
End Sub
Sub ExplicitBreak()
 Debug.Assert False
 Stop
 Bump
End Sub`,
	},
];

it('changes breakpoints between runs without losing state, compiling twice, or resampling for nested calls', async () => {
	const trace: DebugPause[] = [];
	const entries: (DebugRunSettings | undefined)[] = [
		undefined,
		{ breakpoints: [{ module: 'Shared', line: 7 }] },
		{ breakOnEntry: true, breakpoints: [] },
		{},
		{ breakpoints: [] },
	];
	let queries = 0;
	const program = compileProgram({
		modules,
		debugger: {
			breakpoints: [{ module: 'Shared', line: 4 }],
			settings: () => entries[queries++],
			onPause: (pause) => {
				trace.push(pause);
				return 'continue';
			},
		},
	});
	for (let i = 1; i <= entries.length; i++)
		expect(await program.run('Main')).toMatchObject({ value: vLng(i) });
	expect(queries).toBe(entries.length);
	expect(trace.map((p) => [p.reason, p.stack[0]?.line])).toEqual([
		['breakpoint', 7],
		['entry', 3],
		['breakpoint', 4],
	]);
});

it('disables all debugger hooks and restores normal Stop/Assert behavior on undefined', async () => {
	const calls: string[] = [];
	let enabled = true;
	const program = compileProgram({
		modules,
		session: { debug: { print: () => {}, assertFailed: () => calls.push('sink') } },
		debugger: {
			breakOnEntry: true,
			settings: () => (enabled ? { breakOnEntry: false } : undefined),
			shouldPause: () => {
				calls.push('poll');
				return false;
			},
			onPause: (pause) => {
				calls.push(pause.reason);
				return 'continue';
			},
		},
	});
	expect(await program.run('ExplicitBreak')).toMatchObject({ status: 'completed' });
	expect(calls).toContain('assert');
	expect(calls).toContain('stop');
	expect(calls).not.toContain('entry');
	calls.length = 0;
	enabled = false;
	expect(await program.run('ExplicitBreak')).toMatchObject({ status: 'stop' });
	expect(calls).toEqual(['sink']);
	expect(await program.run('Main')).toMatchObject({ value: vLng(2) });
});

it('copies the active selection and consults it again on independent document events', async () => {
	const trace: number[] = [];
	const breakpoints = [
		{ module: 'Sheet', line: 2 },
		{ module: 'Sheet', line: 3 },
	];
	let queries = 0;
	const program = compileProgram({
		modules: [
			{
				name: 'Sheet',
				kind: 'document',
				source: 'Private Sub Worksheet_Change()\nDebug.Print 1\nDebug.Print 2\nEnd Sub',
			},
		],
		documentObjects: { Sheet: hostClass<null>({ name: 'Worksheet', members: {} })(null) },
		debugger: {
			settings: () => {
				queries++;
				return { breakpoints };
			},
			onPause: async (pause) => {
				trace.push(pause.stack[0]?.line ?? 0);
				breakpoints.length = 0;
				return 'continue' as const;
			},
		},
	});
	for (let i = 0; i < 2; i++)
		expect(await program.fireEvent('Sheet', 'Change', [])).toMatchObject({ status: 'completed' });
	expect(queries).toBe(2);
	expect(trace).toEqual([2, 3]);
});

it('bounds dynamic settings and leaves failed selection out of macro error handlers', async () => {
	let attempt = 0;
	const program = compileProgram({
		modules,
		debugger: {
			settings: () => {
				if (++attempt === 1) throw new Error('private details');
				if (attempt === 2) return { breakpoints: Array(1025).fill({ module: 'Shared', line: 2 }) };
				return undefined;
			},
			onPause: () => 'continue',
		},
	});
	for (let i = 0; i < 2; i++) {
		const r = await program.run('Main');
		expect(r).toMatchObject({ status: 'runtime', error: { number: 51 }, steps: 0 });
		expect(JSON.stringify(r)).not.toContain('private details');
	}
	expect(await program.run('Main')).toMatchObject({ value: vLng(1) });
});
