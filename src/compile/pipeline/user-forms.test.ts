import { describe, expect, it } from 'vitest';
import { EMPTY, VbaRuntimeError, hostClass, toStr, vLng, vStr } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions } from './compile';

function form(log: string[], name = 'MainForm', type = 'UserForm') {
	let caption = '';
	return hostClass<null>({
		name: type,
		members: {
			Caption: {
				get: () => vStr(caption),
				let: async (_s, _args, value) => {
					await Promise.resolve();
					caption = toStr(value);
					log.push(name + ' caption ' + caption);
				},
			},
			Show: {
				call: async () => {
					log.push(name + ' show ' + caption);
					return EMPTY;
				},
			},
		},
	})(null);
}

const standard = (source: string, name = 'Entry') => ({ name, kind: 'standard' as const, source });
const document = (source: string, name = 'MainForm') => ({
	name,
	kind: 'document' as const,
	source,
});
const setup = (body: string, options: Partial<CompileOptions> = {}) => {
	const log: string[] = [];
	const host = form(log);
	const program = compileProgram({
		modules: [
			standard('Sub RunIt()\n' + body + '\nEnd Sub\nSub Finish()\nEnd\nEnd Sub'),
			document(`Public Counter As Long
Private Sub UserForm_Initialize()
 Counter = Counter + 1
 Me.Caption = "Hello"
 MainForm.Caption = Me.Caption & "!"
End Sub
Public Function Read() As String
 Read = Me.Caption
End Function
Private Sub UserForm_Activate()
 Debug.Print "active " & Me.Caption
End Sub`),
		],
		documentObjects: { MainForm: host },
		globals: { Dialog: host },
		lazyUserForms: ['mainform', 'MAINFORM'],
		session: { debug: { print: (line) => log.push(line.trim()) } },
		...options,
	});
	return { program, log };
};

describe('host-selected lazy UserForms', () => {
	it('waits for asynchronous initialization before Show and initializes once per reset', async () => {
		const { program, log } = setup('MainForm.Show');
		expect(program.diagnostics).toEqual([]);
		program.procedures();
		expect(log).toEqual([]);
		const first = ['MainForm caption Hello', 'MainForm caption Hello!', 'MainForm show Hello!'];
		expect(await program.run('RunIt')).toMatchObject({ ok: true });
		expect(log).toEqual(first);
		await program.run('RunIt');
		expect(log).toEqual([...first, 'MainForm show Hello!']);
		log.length = 0;
		await program.reset();
		expect(log).toEqual([]);
		await program.run('RunIt');
		expect(log).toEqual(first);
		await program.run('Finish');
		log.length = 0;
		await program.run('RunIt');
		expect(log).toEqual(first);
	});

	it.each([
		['Debug.Print MainForm.Caption', 'Hello!'],
		['Debug.Print Dialog.Caption', 'Hello!'],
		['With MainForm\n Debug.Print .Caption\nEnd With', 'Hello!'],
		['Dim f As Object\nSet f = MainForm\nDebug.Print f.Caption', 'Hello!'],
		['Debug.Print MainForm.Read()', 'Hello!'],
		['Debug.Print MainForm.Counter', '1'],
		['MainForm.Counter = 4\nDebug.Print MainForm.Counter', '4'],
		['MainForm.Caption = "Override"\nDebug.Print MainForm.Caption', 'Override'],
	])('initializes before %s', async (body, want) => {
		const { program, log } = setup(body);
		expect(await program.run('RunIt')).toMatchObject({ ok: true });
		expect(log.slice(0, 2)).toEqual(['MainForm caption Hello', 'MainForm caption Hello!']);
		expect(log.at(-1)).toBe(want);
	});

	it('does not consult the host on load and serializes concurrent first uses', async () => {
		const log: string[] = [];
		const host = form(log);
		let queries = 0;
		const { program } = setup('MainForm.Show', {
			documentObjects: {
				MainForm: {
					...host,
					typeName: () => {
						queries++;
						return 'UserForm';
					},
				},
			},
		});
		program.procedures();
		expect(queries).toBe(0);
		const results = await Promise.all([program.run('RunIt'), program.run('RunIt')]);
		expect(results.every((r) => r.ok)).toBe(true);
		expect(log).toEqual([
			'MainForm caption Hello',
			'MainForm caption Hello!',
			'MainForm show Hello!',
			'MainForm show Hello!',
		]);
		expect(queries).toBe(1);
	});

	it('runs before a document procedure or event, including explicit initialization', async () => {
		const { program, log } = setup('MainForm.Show');
		expect((await program.run('MainForm.Read')).value).toEqual(vStr('Hello!'));
		await program.fireEvent('MainForm', 'Initialize', []);
		expect(log).toHaveLength(2);
		await program.reset();
		log.length = 0;
		await program.fireEvent('MainForm', 'Initialize', []);
		await program.fireEvent('MainForm', 'Initialize', []);
		await program.run('RunIt');
		expect(log).toEqual([
			'MainForm caption Hello',
			'MainForm caption Hello!',
			'MainForm show Hello!',
		]);
		await program.reset();
		log.length = 0;
		await program.fireEvent('MainForm', 'Activate', []);
		expect(log).toEqual(['MainForm caption Hello', 'MainForm caption Hello!', 'active Hello!']);
	});

	it('keeps form state independent and handles cycles between initializers', async () => {
		const log: string[] = [];
		const p = compileProgram({
			modules: [
				standard('Sub Main()\nOne.Show\nTwo.Show\nEnd Sub'),
				document(
					'Private Sub UserForm_Initialize()\nMe.Caption = "A"\nMe.Caption = Two.Caption\nEnd Sub',
					'One',
				),
				document(
					'Private Sub UserForm_Initialize()\nMe.Caption = One.Caption & "B"\nEnd Sub',
					'Two',
				),
			],
			documentObjects: { One: form(log, 'One'), Two: form(log, 'Two') },
			lazyUserForms: ['One', 'Two'],
		});
		expect((await p.run('Main')).ok).toBe(true);
		expect(log).toEqual([
			'One caption A',
			'Two caption AB',
			'One caption AB',
			'One show AB',
			'Two show AB',
		]);
	});

	it('does not auto-run unselected forms or other document classes', async () => {
		const { program, log } = setup('MainForm.Show', { lazyUserForms: [] });
		await program.run('RunIt');
		expect(log).toEqual(['MainForm show ']);
		await program.fireEvent('MainForm', 'Initialize', []);
		expect(log).toHaveLength(3);
		const other = setup('MainForm.Show', {
			documentObjects: { MainForm: form(log, 'Sheet', 'Worksheet') },
		});
		await other.program.run('RunIt');
		expect(log.at(-1)).toBe('Sheet show ');
	});

	it.each([false, true])(
		'propagates failure and retries on next use, async=%s',
		async (asyncFailure) => {
			let attempts = 0;
			let shown = 0;
			const host = hostClass<null>({
				name: 'UserForm',
				members: {
					Start: {
						call: () => {
							if (++attempts > 1) return EMPTY;
							const error = new VbaRuntimeError(5);
							if (asyncFailure) return Promise.reject(error);
							throw error;
						},
					},
					Show: {
						call: () => {
							shown++;
							return EMPTY;
						},
					},
				},
			})(null);
			const p = compileProgram({
				modules: [
					standard('Sub Main()\nMainForm.Show\nEnd Sub'),
					document('Private Sub UserForm_Initialize()\nMe.Start\nEnd Sub'),
				],
				documentObjects: { MainForm: host },
				lazyUserForms: ['MainForm'],
			});
			expect(await p.run('Main')).toMatchObject({
				ok: false,
				error: { number: 5, procedure: 'UserForm_Initialize' },
			});
			expect(shown).toBe(0);
			expect((await p.run('Main')).ok).toBe(true);
			expect((await p.run('Main')).ok).toBe(true);
			expect(attempts).toBe(2);
			expect(shown).toBe(2);
		},
	);

	it('keeps errors trappable by the accessing statement and runs within the original limits', async () => {
		const log: string[] = [];
		const input = { documentObjects: { MainForm: form(log) }, lazyUserForms: ['MainForm'] };
		const p = compileProgram({
			...input,
			modules: [
				standard(
					'Function Main() As Long\nOn Error Resume Next\nMainForm.Show\nMain = Err.Number\nEnd Function',
				),
				document('Private Sub UserForm_Initialize()\nErr.Raise 17\nEnd Sub'),
			],
		});
		expect((await p.run('Main')).value).toEqual(vLng(17));
		const limited = compileProgram({
			...input,
			limits: { maxSteps: 20 },
			modules: [
				standard('Sub Main()\nOn Error Resume Next\nMainForm.Show\nEnd Sub'),
				document('Private Sub UserForm_Initialize()\nDo\nLoop\nEnd Sub'),
			],
		});
		expect(await limited.run('Main')).toMatchObject({ ok: false, status: 'limit' });
		expect(log).toEqual([]);
	});

	it('checks the initializer call graph before executing its first statement', async () => {
		const log: string[] = [];
		const p = compileProgram({
			modules: [
				standard('Sub Main()\nMainForm.Show\nEnd Sub'),
				document('Private Sub UserForm_Initialize()\nMe.Caption = "early"\nBroken.RunBad\nEnd Sub'),
				standard('Option Explicit\nSub RunBad()\nundeclared = 1\nEnd Sub', 'Broken'),
			],
			documentObjects: { MainForm: form(log) },
			lazyUserForms: ['MainForm'],
		});
		expect(await p.run('Main')).toMatchObject({ ok: false, status: 'compile' });
		expect(log).toEqual([]);
	});
});
