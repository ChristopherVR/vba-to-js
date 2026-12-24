// The same program, paused in the same places and asked the same questions, in the interpreter and as
// a debug build: the snapshots, the variables and every answer must agree. The rest covers what only
// the compiler has: the ordinary build, and standalone modules.
import { createInterpreter } from 'vba-interpreter';
import { describe, expect, it } from 'vitest';
import { hostClass, toStr, vLng } from 'vba-interpreter/runtime';
import {
	compileProgram,
	compileToModule,
	compileToSource,
	type CompileOptions,
	type DebugPause,
	type HostedProgram,
} from '../index';

type Request = readonly ['evaluate' | 'assign', string, number];

const MODULE = `Option Explicit
Private Type P
 X As Long
 N(1 To 2) As String
End Type
Enum Colour
 Red = 1
 Green
End Enum
Const Top As Double = 1.5
Private mods(1 To 3) As Long
Private rec As P
Private pool As Box
Private counter As New Collection
Function Main() As String
 Dim n As Long, fixed As String * 4, dy() As Variant, b As New Box, o As Object
 Const Loc = "loc"
 On Error GoTo Oops
 n = 1: fixed = "ab": ReDim dy(1): Set o = New Box: Set pool = o
10 Err.Raise 7
20 Main = n & "|" & fixed & "|" & dy(1) & "|" & b.Size & "|" & pool.Size & "|" & rec.X & rec.N(2) & mods(2)
 Exit Function
Oops:
 Inner n, dy(1), 5, 6, 7
 Resume Next
End Function
Sub Inner(ByRef k As Long, ByRef e As Variant, ParamArray rest() As Variant)
 Static seen As Long
 Dim i As Integer
 seen = seen + 1
 For i = 1 To 1
  With pool
   With rec
    Stop
   End With
  End With
 Next
 pool.Go 3
End Sub
Function Add(a As Long, Optional b As Long = 10) As Long
 a = a + b
 Add = a
End Function`;

const BOX = `Public Size As Long
Private hidden As String
Private arr(1) As Long
Public Sub Go(ByVal by As Long)
 Static t As Long
 t = t + 1
 Stop
 Debug.Print hidden & Size & by & arr(1)
End Sub
Property Get Item(ByVal i As Long) As Long
Attribute Item.VB_UserMemId = 0
 Item = i * 2
End Property
Private Sub Class_Terminate()
 Debug.Print "bye " & Size
End Sub`;

/** What is asked at the pause in Inner: evaluate or assign, the text, the frame. */
const IN_MODULE: Request[] = [
	['evaluate', 'k + seen', 0],
	['evaluate', 'rest(1) & UBound(rest)', 0],
	['evaluate', '.X & .N(1)', 0],
	['evaluate', 'Err.Number & Err.Description', 0],
	['evaluate', 'Erl', 1],
	['evaluate', 'Erl', 0],
	['evaluate', 'Top * Colour.Green + Red', 0],
	['evaluate', 'Loc & fixed & Len(fixed)', 1],
	['assign', 'fixed = "abcdef"', 1],
	['assign', 'n = "77"', 1],
	['assign', 'n = "x"', 1],
	['assign', 'k = k + 1', 0],
	['assign', 'e = "elem"', 0],
	['assign', 'rec.N(2) = "z"', 1],
	['assign', '.X = 9', 0],
	['assign', 'mods(2) = 4', 0],
	['assign', 'mods(9) = 4', 0],
	['assign', 'b.Size = 12', 1],
	['assign', 'pool.Size = 3', 0],
	['evaluate', 'pool(4)', 0],
	['evaluate', 'pool.Item(4)', 0],
	['evaluate', 'Add(n)', 1],
	['evaluate', 'Add(n, 1) & n', 1],
	['evaluate', 'Add((n), 1) & n', 1],
	['evaluate', 'New Box', 0],
	['evaluate', '(New Box).Size', 0],
	['assign', 'Set o = New Box', 1],
	['assign', 'Set o = Nothing', 1],
	['assign', 'Set pool = pool', 0],
	['evaluate', 'rec', 0],
	['evaluate', 'dy', 1],
	['evaluate', 'TypeName(o) & VarType(dy)', 1],
	['evaluate', 'counter.Count', 0],
	['assign', 'seen = 40', 0],
	['assign', 'i = 99999', 0],
	['evaluate', 'i', 0],
	['evaluate', 'Me.Size', 0],
	['evaluate', 'Inner(1)', 0],
	['evaluate', 'x', 0],
	['assign', 'Top = 3', 0],
	['assign', 'Let n = 5: n = 6', 1],
	['assign', 'Debug.Print 1', 0],
	['evaluate', 'Module1.Add(2)', 0],
	['evaluate', 'IIf(k > 1, "big", "small")', 0],
	['assign', 'ReDim dy(3)', 1],
	['assign', 'LSet fixed = "q"', 1],
	['evaluate', 'k Like "7*"', 0],
	['evaluate', '#1/2/2020#', 0],
	['evaluate', 'CreateObject("Nope")', 0],
	['assign', 'dy(0) = Array(1, "a")', 1],
	['evaluate', 'dy(0)(1)', 1],
	['assign', 'rec = rec', 0],
	['evaluate', 'Main', 1],
	['evaluate', 'hidden', 0],
	['evaluate', 'Array(rec.X, k)', 0],
	['evaluate', 'CDec(1.25)', 0],
	['assign', 'rest(0) = 1', 0],
	['evaluate', 'rest(0)', 0],
	['evaluate', 'Eval("1")', 0],
];
/** What is asked at the pause in Box.Go. */
const IN_CLASS: Request[] = [
	['assign', 'hidden = "H"', 0],
	['evaluate', 'hidden & Me.Size & by & t', 0],
	['assign', 'arr(1) = 8', 0],
	['assign', 'Size = 21', 0],
	['assign', 'Me.Size = Size + 1', 0],
	['evaluate', 'Item(3)', 0],
	['evaluate', 'Me(3)', 0],
	['evaluate', 'k', 1],
	['assign', 'k = 55', 1],
	['assign', 't = 5', 0],
	['evaluate', 'Me Is pool', 0],
	['evaluate', 'Main(1)', 0],
];

const modules: CompileOptions['modules'] = [
	{ name: 'Module1', kind: 'standard', source: MODULE },
	{ name: 'Box', kind: 'class', source: BOX },
];

/** Everything a debugger sees of one run, with `ask` put at the pauses in turn. */
async function session(create: typeof compileProgram, ask: readonly Request[][]) {
	const seen: unknown[] = [];
	const rounds = [...ask];
	const program = create({
		modules,
		session: { debug: { print: (line) => seen.push(line) } },
		debugger: {
			onPause: async (pause, inspector) => {
				const variables = () => pause.stack.map((_, frame) => inspector?.variables(frame));
				seen.push(pause, variables());
				for (const [kind, text, frame] of rounds.shift() ?? [])
					seen.push([text, await inspector?.[kind](text, frame)]);
				seen.push(variables());
				return 'continue' as const;
			},
		},
	});
	const result = await program.run('Main');
	return [...seen, result.status, result.ok && result.value ? toStr(result.value) : result.error];
}

const single = (source: string): CompileOptions['modules'] => [
	{ name: 'M', kind: 'standard', source },
];

describe('debug builds', () => {
	it('answers watches and edits as the interpreter does', async () => {
		const ask = [IN_MODULE, IN_CLASS];
		const compiled = await session(compileProgram, ask);
		const interpreted = await session(createInterpreter as typeof compileProgram, ask);
		// The interpreter ends a procedure's objects with the caller's statement.
		const ends = (x: unknown): boolean => typeof x === 'string' && x.startsWith('bye ');
		expect(compiled.filter((x) => !ends(x))).toEqual(interpreted.filter((x) => !ends(x)));
		expect(compiled.filter(ends).sort()).toEqual(interpreted.filter(ends).sort());
		expect(compiled.at(-2)).toBe('completed');
		// `pool` is new: evaluating Main(1) ran its Set.
		expect(compiled.at(-1)).toBe('55|abcd|elem|12|0|9z4');
	});

	it('does not assign to Me', async () => {
		const compiled = await session(compileProgram, [[], [['assign', 'Set Me = Nothing', 0]]]);
		expect(compiled).toContainEqual(['Set Me = Nothing', expect.objectContaining({ ok: false })]);
	});

	it('leaves the ordinary build alone', () => {
		const { source } = compileToSource({ modules });
		expect(source).not.toMatch(/\$df|\$\.dbg/);
		const debug = compileToSource({ modules, debugger: { onPause: () => 'continue' } });
		expect(debug.source).toContain('await $df.pause()');
		expect(debug.lines).toEqual(compileToSource({ modules }).lines);
	});

	it('reports errors where an ordinary build does', async () => {
		const source = 'Sub Main()\nDim d As Long\nIf d = 0 Then\nDebug.Print 1 / d\nEnd If\nEnd Sub';
		const debug = compileProgram({
			modules: single(source),
			debugger: { breakOnEntry: true, onPause: async () => 'stepInto' as const },
		});
		const result = await debug.run('Main');
		expect(result).toEqual(await compileProgram({ modules: single(source) }).run('Main'));
		expect(result).toMatchObject({ error: { number: 11, line: 4 } });
	});

	it('pauses in a call a host makes into an object of the program', async () => {
		let handed: { get(name: string, args: []): unknown } | undefined;
		const keep = hostClass<null>({
			name: 'Keeper',
			members: {
				Keep: {
					call: (_, [v]) => {
						if (v?.vt === 9) handed = v.v as unknown as typeof handed;
						return vLng(0);
					},
				},
			},
		})(null);
		const seen: DebugPause[] = [];
		const program = compileProgram({
			modules: [
				...single('Sub Main()\nHost.Keep New Part\nEnd Sub'),
				{
					name: 'Part',
					kind: 'class',
					source: 'Property Get Size() As Long\nSize = 5\nEnd Property',
				},
			],
			globals: { Host: keep },
			debugger: {
				breakpoints: [{ module: 'Part', line: 2 }],
				onPause: async (pause) => {
					seen.push(pause);
					return 'continue' as const;
				},
			},
		});
		await program.run('Main');
		expect(await handed?.get('Size', [])).toEqual(vLng(5));
		expect(seen.map((p) => p.stack.map((f) => f.procedure))).toEqual([['Size']]);
		expect(program.isRunning).toBe(false);
	});

	it('recovers when a run is cancelled while an evaluation waits on the host', async () => {
		const abort = new AbortController();
		let first = true;
		const slow = hostClass<null>({
			name: 'Slow',
			members: { Value: { get: () => new Promise<never>(() => {}) } },
		})(null);
		const program = compileProgram({
			modules: single('Function Main() As Long\nMain = 3\nEnd Function'),
			globals: { Slow: slow },
			isCancelled: () => abort.signal.aborted,
			debugger: {
				settings: () => ({ breakOnEntry: first }),
				onPause: async (_, inspector) => {
					first = false;
					setTimeout(() => abort.abort(), 5);
					await inspector?.evaluate('Slow.Value');
					return 'continue' as const;
				},
			},
		});
		expect(await program.run('Main')).toMatchObject({ status: 'cancel' });
		expect(program.isRunning).toBe(false);
	});

	it('ends an evaluation with its run, also when only polling or dispose says so', async () => {
		for (const how of ['poll', 'dispose'] as const) {
			let cancelled = false;
			let first = true;
			let answer: unknown;
			const answers: ((v: ReturnType<typeof vLng>) => void)[] = [];
			const slow = hostClass<null>({
				name: 'Slow',
				members: { Value: { get: () => new Promise((resolve) => void answers.push(resolve)) } },
			})(null);
			const printed: string[] = [];
			const program = compileProgram({
				modules: single(
					'Dim n As Long\nFunction Main() As Long\nMain = n\nEnd Function\nFunction Work()\nWork = Slow.Value\nn = 9\nDebug.Print "late"\nEnd Function',
				),
				globals: { Slow: slow },
				isCancelled: () => cancelled,
				session: { debug: { print: (line) => printed.push(line) } },
				debugger: {
					settings: () => ({ breakOnEntry: first }),
					onPause: async (_, inspector) => {
						first = false;
						setTimeout(() => (how === 'poll' ? (cancelled = true) : program.dispose()), 5);
						answer = await inspector?.evaluate('Work()');
						return 'continue' as const;
					},
				},
			});
			expect(await program.run('Main')).toMatchObject({ status: 'cancel' });
			expect(answer).toMatchObject({ ok: false });
			cancelled = false;
			for (const settle of answers) settle(vLng(1));
			await new Promise((resolve) => setTimeout(resolve, 5));
			expect(printed).toEqual([]);
			if (how === 'poll') expect(await program.run('Main')).toMatchObject({ value: vLng(0) });
		}
	});

	it('takes a command from any thenable', async () => {
		const thenable = { then: (done: (c: 'continue') => void) => done('continue') };
		const program = compileProgram({
			modules: single('Function Main() As Long\nMain = 3\nEnd Function'),
			debugger: { breakOnEntry: true, onPause: () => thenable as unknown as Promise<'continue'> },
		});
		expect(await program.run('Main')).toMatchObject({ value: vLng(3) });
	});

	it('is not there in a standalone module compiled without it', async () => {
		expect(compileProgram({ modules }).supportsDebugger).toBe(true);
		const { code } = await compileToModule({ modules });
		const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
		const { createProgram } = (await import(/* @vite-ignore */ url)) as {
			createProgram: () => HostedProgram;
		};
		expect(createProgram().supportsDebugger).toBe(false);
	});
});

describe('a debug build of a program that counts objects', () => {
	const modules = [
		{
			name: 'M',
			kind: 'standard' as const,
			source: `Sub Main()
 Dim o As New C
 Sb 1, 2 + 3
End Sub
Sub Sb(n, Optional m, Optional k)
 Debug.Print "a"
 Debug.Print "b"
End Sub`,
		},
		{
			name: 'C',
			kind: 'class' as const,
			source: 'Private Sub Class_Terminate()\nDebug.Print "bye"\nEnd Sub',
		},
	];
	const run = async (make: typeof compileProgram) => {
		const log: string[] = [];
		const program = make({
			modules,
			session: { debug: { print: (line: string) => log.push(line) } },
			debugger: {
				breakpoints: [{ module: 'M', line: 6 }],
				onPause: async (pause, inspector) => {
					log.push(JSON.stringify(pause.stack[0]?.locals));
					await inspector?.evaluate('New C');
					return 'continue' as const;
				},
			},
		});
		await program.run('Main');
		program.dispose();
		return log;
	};

	it('shows omitted and temporary arguments, and drops what a watch made as the interpreter does', async () => {
		const log = await run(compileProgram);
		expect(log).toEqual(await run(createInterpreter as unknown as typeof compileProgram));
		expect(log[0]).toContain('"name":"k"');
		expect(log.slice(1)).toEqual(['a', 'bye', 'b']);
	});
});
