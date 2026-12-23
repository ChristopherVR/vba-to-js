// A host that answers after the run ended, and a host member that starts a run and goes on waiting.
import { describe, expect, it } from 'vitest';
import { hostClass, toStr, vLng, type Value } from 'vba-interpreter/runtime';
import type { VbaProgram, VbaRunResult } from 'vba-interpreter/exec';
import { compileProgram } from '../index';
import { DEBUGGED } from '../test-support/run-vba';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('a host that answers after its run was ended', () => {
	const SOURCE = `Public D As New C
Sub Show(a, Optional b): Debug.Print "shown": End Sub
Sub Other(): Debug.Print "other": End Sub
Sub Main()
  STATEMENT
End Sub`;
	const CLASS = `Attribute VB_Name = "C"
Public Property Get Value()
Attribute Value.VB_UserMemId = 0
  Debug.Print "read"
End Property
Public Property Let N(x): Debug.Print "let": End Property`;
	const RUNS = (['limit', 'cancel'] as const).flatMap((how) =>
		[{}, DEBUGGED].map((options) => [how, options] as const),
	);
	it.each(['Show Host.Slow()', 'Debug.Print Host.Slow() + D', 'D.N = Host.Slow()'])(
		'runs no more of %s',
		async (statement) => {
			for (const [how, options] of RUNS) {
				const out: string[] = [];
				const abort = new AbortController();
				let answer: (v: Value) => void = () => undefined;
				const slow = new Promise<Value>((resolve) => (answer = resolve));
				const program = compileProgram({
					...options,
					modules: [
						{ name: 'M', kind: 'standard', source: SOURCE.replace('STATEMENT', statement) },
						{ name: 'C', kind: 'class', source: CLASS },
					],
					globals: {
						Host: hostClass<null>({ name: 'Host', members: { Slow: { get: () => slow } } })(null),
					},
					session: { debug: { print: (line) => void out.push(line) } },
					limits: { maxMillis: how === 'limit' ? 20 : 5000 },
					signal: abort.signal,
				});
				if (how === 'cancel') setTimeout(() => abort.abort(), 5);
				expect((await program.run('Main')).status).toBe(how);
				if (how === 'limit') await program.run('Other');
				answer(vLng(1));
				await wait(5);
				expect(out).toEqual(how === 'limit' ? ['other'] : []);
			}
		},
	);
});

it.each([{}, DEBUGGED])(
	'queues a run behind a host member that still waits after a run of its own',
	async (options) => {
		const out: string[] = [];
		let other: Promise<VbaRunResult> | undefined;
		const Host = hostClass<null>({
			name: 'Host',
			members: {
				Num: { get: () => wait(1).then(() => vLng(1)) },
				Run: {
					call: async (_s, [name]) => {
						const r = await program.run(toStr(name as Value));
						other ??= wait(1).then(() => program.run('Other'));
						await wait(10);
						return r.value ?? vLng(0);
					},
				},
			},
		})(null);
		const program: VbaProgram = compileProgram({
			...options,
			modules: [
				{
					name: 'M',
					kind: 'standard',
					source: `Sub Other(): Debug.Print "other": End Sub
Function Inner(): Inner = Host.Num(): Debug.Print "inner": End Function
Function Outer(): Outer = Host.Run("Inner") + Host.Run("Inner"): Debug.Print "outer": End Function
Sub Main()
  Debug.Print Host.Run("Outer"): Debug.Print "end"
End Sub`,
				},
			],
			globals: { Host },
			session: { debug: { print: (line) => void out.push(line.trim()) } },
		});
		expect((await program.run('Main')).status).toBe('completed');
		await other;
		expect(out).toEqual(['inner', 'inner', 'outer', '2', 'end', 'other']);
	},
);
