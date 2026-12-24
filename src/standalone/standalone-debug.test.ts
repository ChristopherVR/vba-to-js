// A standalone module compiled with `debugger: true` pauses, steps and shows its variables.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
	compileToModule,
	type DebugCommand,
	type DebugInspector,
	type ProgramDebugger,
} from '../compile/index';

type ModuleSource = Parameters<typeof compileToModule>[0]['modules'][number];
import type { createStandalone } from '../compile/run/standalone';

const root = mkdtempSync(join(tmpdir(), 'vba-debug-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const modules: ModuleSource[] = [
	{
		name: 'M',
		kind: 'standard',
		source:
			'Sub Main()\nDim n As Long, k As New K\nn = 4\nk.Total = n\nn = n + 1\nn = n + 1\nEnd Sub',
	},
	{ name: 'K', kind: 'class', source: 'Public Total As Long' },
];

type Create = (
	options?: Parameters<typeof createStandalone>[2],
) => ReturnType<typeof createStandalone>;

async function load(name: string, debug: boolean, source = modules): Promise<Create> {
	const { code, diagnostics } = await compileToModule({ modules: source, debugger: debug });
	expect(diagnostics).toEqual([]);
	const file = join(root, `${name}.mjs`);
	writeFileSync(file, code);
	const loaded = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as {
		createProgram: Create;
	};
	return loaded.createProgram;
}

describe('a debugged standalone module', () => {
	it('stops at a breakpoint, steps and answers the names of variables', async () => {
		const create = await load('debug', true);
		const seen: unknown[] = [];
		const debug: ProgramDebugger = {
			breakpoints: [{ module: 'M', line: 5 }],
			async onPause({ reason, stack }, inspector): Promise<DebugCommand> {
				const n = await inspector!.evaluate('N');
				seen.push(reason, stack[0]?.line, n.ok && n.result.value);
				if (reason !== 'breakpoint') return 'continue';
				const k = (await inspector!.variables()).find((v) => v.name === 'k');
				seen.push(k?.members?.map((m) => [m.name, m.value]));
				seen.push((await inspector!.evaluate('n + 1')).ok, (await inspector!.assign('k = 9')).ok);
				return 'stepOver';
			},
		};
		const program = create({ debugger: debug });
		expect(program.supportsDebugger).toBe(true);
		expect((await program.run('Main')).status).toBe('completed');
		expect(seen).toEqual(['breakpoint', 5, 4, [['Total', 4]], true, false, 'step', 6, 5]);
	});

	it('evaluates members, elements, literals and operators, and assigns to variables', async () => {
		const create = await load('watches', true, [
			{
				name: 'M',
				kind: 'standard',
				source: `Type R
A As Long
B(2) As String
End Type
Sub Main()
Dim n As Integer, v, a(1 To 3) As Long, r1 As R, k As New K, o As Object, s As String, f As String * 3, d As Double
n = 4: v = 32767: a(2) = 7: r1.A = 5: r1.B(1) = "x": k.Total = 9: Set o = k: s = "Abc": d = 0.1
k.Go
Debug.Print n; v; s; o Is Nothing
End Sub`,
			},
			{
				name: 'K',
				kind: 'class',
				source: `Public Total As Long
Private hidden As Long
Public Function Twice(ByVal x As Long) As Long
Twice = 2 * x
End Function
Public Sub Go()
hidden = 3
Total = Total + 1
End Sub`,
			},
		]);
		const answers: Record<string, unknown> = {};
		const ask = async (i: DebugInspector, ...texts: string[]) => {
			for (const text of texts) {
				const r = await i.evaluate(text);
				answers[text] = r.ok ? r.result.value : (r.number ?? r.message.slice(0, 26));
			}
		};
		const put = async (i: DebugInspector, ...texts: string[]) => {
			for (const text of texts) {
				const r = await i.assign(text);
				answers[text] = r.ok || (r.number ?? r.message.slice(0, 26));
			}
		};
		const refused = 'A standalone module cannot';
		const debug: ProgramDebugger = {
			breakpoints: [
				{ module: 'M', line: 9 },
				{ module: 'K', line: 8 },
			],
			async onPause({ stack }, i): Promise<DebugCommand> {
				if (!i) return 'continue';
				if (stack[0]?.module === 'K') await ask(i, 'hidden', 'Me.Total + hidden', 'Total * 2');
				else {
					await ask(i, 'n + 1', 'n * 2 ^ 3 - 1', '(n + 1) * 2', '-n', 'Not n', 'n \\ 3', 'n Mod 3');
					await ask(
						i,
						'a(2)',
						'a(n - 2)',
						'a(4)',
						'r1.A',
						'r1.b(1)',
						'r1.C',
						'k.Total',
						'k.Twice(n)',
					);
					await ask(
						i,
						'o.Twice(a(2)) + 1',
						'o.Nope',
						'o.hidden',
						's & "d""e"',
						's = "abc"',
						's < "b"',
					);
					await ask(
						i,
						'v + 1',
						'n > 3 And s Like "A*"',
						'o Is k',
						'o Is Nothing',
						'1.5e1',
						'.5',
						'70000',
					);
					await ask(
						i,
						'd + 0.2 + 0.3',
						'k + 1',
						'UBound(a)',
						'M',
						'n +',
						'n; 1',
						'eval("1")',
						'n 2',
						'n%',
					);
					await ask(i, 'constructor', 'k.constructor', 'r1.__proto__', 'Me', '');
					await put(i, 'n = "12"', 'n = 40000', 's = n & "!"', 'v = a(2) + 1', 'Set o = Nothing');
					await put(
						i,
						'f = "a"',
						'a = 1',
						'a(1) = 2',
						'k = 1',
						'Set k = o',
						'Set n = o',
						'x = 1',
						'n+1',
					);
					await ask(i, 'n', 's', 'v', 'o', 'n = 12');
				}
				return 'continue';
			},
		};
		const program = create({ debugger: debug });
		expect((await program.run('Main')).status).toBe('completed');
		expect(answers).toEqual({
			hidden: 3,
			'Me.Total + hidden': 12,
			'Total * 2': 18,
			'n + 1': 5,
			'n * 2 ^ 3 - 1': 31,
			'(n + 1) * 2': 10,
			'-n': -4,
			'Not n': -5,
			'n \\ 3': 1,
			'n Mod 3': 1,
			'a(2)': 7,
			'a(n - 2)': 7,
			'a(4)': 9,
			'r1.A': 5,
			'r1.b(1)': 'x',
			'r1.C': 438,
			'k.Total': 10,
			'k.Twice(n)': 8,
			'o.Twice(a(2)) + 1': 15,
			'o.Nope': 438,
			'o.hidden': 438,
			's & "d""e"': 'Abcd"e',
			's = "abc"': false,
			's < "b"': true,
			// An Integer overflows, a Variant becomes a Long.
			'v + 1': refused,
			'n > 3 And s Like "A*"': true,
			'o Is k': true,
			'o Is Nothing': false,
			'1.5e1': 15,
			'.5': 0.5,
			'70000': 70000,
			'd + 0.2 + 0.3': refused,
			'k + 1': refused,
			'UBound(a)': refused,
			M: refused,
			'n +': refused,
			'n; 1': refused,
			'eval("1")': refused,
			'n 2': refused,
			'n%': refused,
			constructor: refused,
			'k.constructor': 438,
			'r1.__proto__': refused,
			Me: refused,
			'': refused,
			'n = "12"': true,
			'n = 40000': 6,
			's = n & "!"': true,
			'v = a(2) + 1': true,
			'Set o = Nothing': true,
			'f = "a"': refused,
			'a = 1': refused,
			'a(1) = 2': refused,
			'k = 1': refused,
			'Set k = o': true,
			'Set n = o': refused,
			'x = 1': refused,
			'n+1': refused,
			n: 12,
			s: '12!',
			v: 8,
			o: null,
			'n = 12': true,
		});
	});

	it('runs without one, and refuses one it was not compiled for', async () => {
		const create = await load('undebugged', true);
		expect((await create().run('Main')).status).toBe('completed');
		const plain = await load('plain', false);
		expect(plain().supportsDebugger).toBe(false);
		expect(() => plain({ debugger: { onPause: () => 'continue' } })).toThrow(TypeError);
	});
});
