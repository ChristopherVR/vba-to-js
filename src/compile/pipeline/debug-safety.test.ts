import { describe, expect, it } from 'vitest';
import { compileProgram, type DebugCommand, type DebugPause, type ProgramDebugger } from '../index';
import { hostClass, vLng, type Ref } from 'vba-interpreter/runtime';

const single = (source: string) => [{ name: 'Code', kind: 'standard' as const, source }];

describe('debug controls and limits', () => {
	it('bounds breakpoint input at creation', () => {
		for (const breakpoints of [
			[{ module: 'Code', line: 0 }],
			Array(1025).fill({ module: 'Code', line: 1 }),
		]) {
			expect(() =>
				compileProgram({ modules: [], debugger: { breakpoints, onPause: () => 'continue' } }),
			).toThrow(RangeError);
		}
	});

	it.each(['signal', 'isCancelled', 'dispose', 'deadline'] as const)(
		'leaves a suspended run on %s and ignores a late command',
		async (how) => {
			const signal = new AbortController();
			let release: (cmd: DebugCommand) => void = () => {};
			let paused: () => void = () => {};
			const entered = new Promise<void>((resolve) => {
				paused = resolve;
			});
			const printed: string[] = [];
			let cancel = false;
			const p = compileProgram({
				modules: single('Sub Main()\nOn Error Resume Next\nDebug.Print 1\nEnd Sub'),
				signal: signal.signal,
				isCancelled: () => cancel,
				limits: { maxMillis: how === 'deadline' ? 100 : 2000 },
				session: { debug: { print: (text) => printed.push(text) } },
				debugger: {
					breakpoints: [{ module: 'Code', line: 3 }],
					onPause: () =>
						new Promise<DebugCommand>((resolve) => {
							release = resolve;
							paused();
						}),
				},
			});
			const running = p.run('Main');
			await entered;
			expect(p.isRunning).toBe(true);
			if (how === 'signal') signal.abort();
			if (how === 'isCancelled') cancel = true;
			if (how === 'dispose') p.dispose();
			expect(await running).toMatchObject({ status: how === 'deadline' ? 'limit' : 'cancel' });
			release('continue');
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(printed).toEqual([]);
			expect(p.isRunning).toBe(false);
		},
	);

	it('queues a program run started from inside an observer', async () => {
		const printed: string[] = [];
		let nested: Promise<unknown> | undefined;
		const p = compileProgram({
			modules: single(
				'Sub Main()\nDebug.Print "outer"\nEnd Sub\nSub Other()\nDebug.Print "inner"\nEnd Sub',
			),
			session: { debug: { print: (text) => printed.push(text) } },
			debugger: {
				breakpoints: [{ module: 'Code', line: 2 }],
				onPause: async () => {
					nested = p.run('Other');
					return 'continue' as const;
				},
			},
		});
		expect(await p.run('Main')).toMatchObject({ status: 'completed' });
		await nested;
		expect(printed).toEqual(['outer', 'inner']);
	});

	it('retains the statement limit during repeated steps', async () => {
		let visits = 0;
		const options = {
			modules: single('Sub Main()\nDo\nDebug.Print 1\nLoop\nEnd Sub'),
			limits: { maxSteps: 11 },
		};
		const ordinary = await compileProgram(options).run('Main');
		const p = compileProgram({
			...options,
			debugger: {
				breakOnEntry: true,
				onPause: async () => {
					visits++;
					return 'stepInto' as const;
				},
			},
		});
		expect(ordinary.status).toBe('limit');
		expect(await p.run('Main')).toEqual(ordinary);
		// A pause is not metered: a compiled run counts procedures entered and loop iterations
		// (the interpreter counts each instruction, so there the limit comes after 6 pauses).
		expect(visits).toBe(10);
	});

	it('keeps callback errors out of On Error and does not leak their messages', async () => {
		const observers: ProgramDebugger['onPause'][] = [
			() => {
				throw new Error('private');
			},
			async () => {
				throw new Error('private');
			},
			() => 'unknown' as DebugCommand,
		];
		for (const onPause of observers) {
			const p = compileProgram({
				modules: single('Sub Main()\nOn Error Resume Next\nStop\nEnd Sub'),
				debugger: { onPause },
			});
			const r = await p.run('Main');
			expect(r).toMatchObject({ status: 'runtime', error: { number: 51 } });
			expect(JSON.stringify(r)).not.toContain('private');
		}
	});
});

describe('read-only snapshots', () => {
	it('copies only primitive data without reading object, host reference or lazy variables', async () => {
		let reads = 0;
		const doc = hostClass<null>({
			name: 'Worksheet',
			defaultMember: 'Value',
			members: {
				Value: {
					get: () => {
						reads++;
						return vLng(5);
					},
				},
			},
		})(null);
		const external: Ref = {
			get() {
				reads++;
				return vLng(7);
			},
			set() {
				reads++;
			},
		};
		const seen: DebugPause[] = [];
		const p = compileProgram({
			modules: [
				{
					name: 'Sheet',
					kind: 'document',
					source: `Private Sub Worksheet_Change(ByRef n As Long)
 Dim lazy As New Tracker, obj As Object, data(2) As Long
 Dim money As Currency, amount As Variant
 Static calls As Integer
 Set obj=Me
 money=1.23@
 amount=CDec(17)
 calls=calls+1
 Stop
End Sub`,
				},
				{
					name: 'Tracker',
					kind: 'class',
					source: 'Private Sub Class_Initialize()\nErr.Raise 11\nEnd Sub',
				},
			],
			documentObjects: { Sheet: doc },
			debugger: {
				onPause: (data) => {
					seen.push(data);
					return 'continue';
				},
			},
		});
		expect(await p.fireEvent('Sheet', 'Change', [external])).toMatchObject({ status: 'completed' });
		expect(reads).toBe(0);
		const frame = seen[0]?.stack[0];
		expect(frame?.locals).toEqual([
			{ name: 'money', vt: 6, value: '1.2300' },
			{ name: 'amount', vt: 14, value: '17' },
			{ name: 'calls', vt: 2, value: 1 },
		]);
		for (const data of [seen[0], seen[0]?.stack, frame, frame?.locals, frame?.locals[0]])
			expect(Object.isFrozen(data)).toBe(true);
	});

	it('skips accessor-backed data from an external Variant', async () => {
		let reads = 0;
		const seen: DebugPause[] = [];
		const p = compileProgram({
			modules: single('Sub Main(ByVal text As Variant)\nStop\nEnd Sub'),
			debugger: {
				onPause: (data) => {
					seen.push(data);
					return 'continue';
				},
			},
		});
		expect(
			await p.run('Main', [
				{
					vt: 8,
					get v() {
						reads++;
						return 'private';
					},
				},
			]),
		).toMatchObject({ status: 'completed' });
		expect(seen[0]?.stack[0]?.locals).toEqual([]);
		expect(reads).toBe(0);
	});

	it('bounds frames, slots and string output on recursive procedures', async () => {
		const seen: DebugPause[] = [];
		const names = Array.from({ length: 40 }, (_, i) => 'n' + i).join(', ');
		const p = compileProgram({
			modules: single(`Sub Main()
 Recurse 35
End Sub
Sub Recurse(ByVal level As Long)
 Dim text As String
 Dim ${names}
 text = String(1000, "x")
 If level > 0 Then
   Recurse level - 1
 Else
   Stop
 End If
End Sub`),
			debugger: {
				onPause: (data) => {
					seen.push(data);
					return 'continue';
				},
			},
		});
		expect(await p.run('Main')).toMatchObject({ status: 'completed' });
		expect(seen[0]?.stackTruncated).toBe(true);
		expect(seen[0]?.stack.length).toBe(32);
		for (const frame of seen[0]?.stack ?? []) {
			expect(frame.localsTruncated).toBe(true);
			expect(frame.locals.length).toBe(32);
			expect(frame.locals[1]).toEqual({
				name: 'text',
				vt: 8,
				value: 'x'.repeat(256),
				truncated: true,
			});
		}
	});
});
