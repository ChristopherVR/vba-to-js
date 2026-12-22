import { describe, expect, it } from 'vitest';
import { EMPTY, VbaRuntimeError, hostClass, type VbaObject } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions } from './compile';

const standard = (source: string) => ({ name: 'Entry', kind: 'standard' as const, source });
const document = (source: string, name = 'Dialog') => ({ name, kind: 'document' as const, source });
const init = 'Private Sub UserForm_Initialize()\nDebug.Print "init"\nEnd Sub';
const query = (body: string) =>
	'Private Sub UserForm_QueryClose(Cancel As Integer, CloseMode As Integer)\n' + body + '\nEnd Sub';
const deactivate = 'Private Sub UserForm_Deactivate()\nDebug.Print "inactive"\nEnd Sub';

function setup(body: string, source: string = init, options: Partial<CompileOptions> = {}) {
	const log: string[] = [];
	const host = hostClass<null>({
		name: 'UserForm',
		members: {
			Hide: {
				call: () => {
					log.push('hide');
					return EMPTY;
				},
			},
		},
	})(null);
	const program = compileProgram({
		modules: [
			standard('Option Explicit\nSub RunIt()\n' + body + '\nEnd Sub'),
			document('Option Explicit\n' + source),
		],
		documentObjects: { Dialog: host },
		globals: { AliasForm: host },
		lazyUserForms: ['dialog'],
		unloadUserForm: async (name, object) => {
			await Promise.resolve();
			expect(object).toBe(host);
			log.push('closed ' + name);
			return true;
		},
		session: { debug: { print: (line) => log.push(line.trim()) } },
		...options,
	});
	return { program, log };
}

describe('Load and Unload for selected document UserForms', () => {
	it('loads without showing, keeps hidden state, and permits Unload Me in a form event', async () => {
		const { program, log } = setup(
			'Load Dialog\nLoad AliasForm\nDialog.Hide\nLoad Dialog',
			[
				init,
				query(
					'Debug.Print CloseMode = vbFormCode\nDebug.Print TypeName(Cancel)\nDebug.Print TypeName(CloseMode)',
				),
				deactivate,
				'Private Sub UserForm_Activate()\nUnload Me\nEnd Sub',
			].join('\n'),
		);
		expect(program.diagnostics).toEqual([]);
		expect(log).toEqual([]);
		expect(await program.run('RunIt')).toMatchObject({ ok: true });
		expect(log).toEqual(['init', 'hide']);
		expect(await program.fireEvent('Dialog', 'Activate', [])).toMatchObject({ ok: true });
		expect(log).toEqual([
			'init',
			'hide',
			'True',
			'Integer',
			'Integer',
			'closed Dialog',
			'inactive',
		]);
		await program.run('RunIt');
		expect(log.slice(-2)).toEqual(['init', 'hide']);
	});

	it('retains state when QueryClose is cancelled, releases it after acceptance', async () => {
		const source = [
			'Public Counter As Long',
			init,
			query('Counter = Counter + 1\nIf Counter = 1 Then Cancel = -1'),
			deactivate,
			'Public Function Tick() As Long\nStatic N As Long\nN = N + 1\nTick = N\nEnd Function',
		].join('\n');
		const { program, log } = setup(
			`Debug.Print Dialog.Tick()
			Unload Dialog
			Debug.Print Dialog.Counter
			Debug.Print Dialog.Tick()
			Unload AliasForm
			Debug.Print Dialog.Counter
			Debug.Print Dialog.Tick()`,
			source,
		);
		expect(await program.run('RunIt')).toMatchObject({ ok: true });
		expect(log).toEqual(['init', '1', '1', '2', 'closed Dialog', 'inactive', 'init', '0', '1']);
	});

	it('keeps other forms loaded, evaluates the subject once and supports forms with no initializer', async () => {
		const log: string[] = [];
		const make = () => hostClass<null>({ name: 'UserForm', members: {} })(null);
		const first = make(),
			second = make();
		const program = compileProgram({
			modules: [
				standard(`Sub RunIt()
					One.Counter = 1
					Two.Counter = 2
					Unload Which()
					Debug.Print One.Counter
					Debug.Print Two.Counter
				End Sub
				Function Which() As Object
					Debug.Print "once"
					Set Which = One
				End Function`),
				document('Public Counter As Long\n' + deactivate, 'One'),
				document('Public Counter As Long\n' + init, 'Two'),
			],
			session: { debug: { print: (s) => log.push(s.trim()) } },
			documentObjects: { One: first, Two: second },
			lazyUserForms: ['One', 'Two'],
			unloadUserForm: (name, obj) => {
				expect(obj).toBe(first);
				log.push(name);
				return false;
			},
		});
		expect(await program.run('RunIt')).toMatchObject({ ok: true });
		expect(log).toEqual(['init', 'once', 'One', '0', '2']);
	});

	it.each([false, true])('keeps a failed close retryable, async=%s', async (asyncFailure) => {
		let attempts = 0;
		const { program, log } = setup('Unload Dialog\nLoad Dialog', init + '\n' + deactivate, {
			unloadUserForm: () => {
				if (++attempts === 1) {
					const failure = new VbaRuntimeError(5);
					if (asyncFailure) return Promise.reject(failure);
					throw failure;
				}
				return true;
			},
		});
		expect(await program.run('RunIt')).toMatchObject({ ok: false, error: { number: 5 } });
		expect(log).toEqual(['init']);
		expect(await program.run('RunIt')).toMatchObject({ ok: true });
		expect(log).toEqual(['init', 'inactive', 'init']);
	});

	it('restores the loaded state when QueryClose fails and clears state if Deactivate fails after close', async () => {
		for (const accepted of [false, true]) {
			const event = accepted
				? 'Private Sub UserForm_Deactivate()\nErr.Raise 17\nEnd Sub'
				: query('Err.Raise 17');
			const { program, log } = setup(
				'On Error Resume Next\nUnload Dialog\nDebug.Print Err.Number\nLoad Dialog',
				init + '\n' + event,
			);
			expect(await program.run('RunIt')).toMatchObject({ ok: true });
			expect(log).toEqual(accepted ? ['init', 'closed Dialog', '17', 'init'] : ['init', '17']);
		}
	});

	it('guards recursive Unload and shares the accessing run limits', async () => {
		const { program, log } = setup(
			'Unload Dialog',
			init + '\n' + query('On Error Resume Next\nUnload Me\nDebug.Print Err.Number'),
		);
		expect(await program.run('RunIt')).toMatchObject({ ok: true });
		expect(log).toEqual(['init', '365', 'closed Dialog']);
		const limited = setup('On Error Resume Next\nUnload Dialog', query('Do\nLoop'), {
			limits: { maxSteps: 15 },
		});
		expect(await limited.program.run('RunIt')).toMatchObject({ ok: false, status: 'limit' });
		expect(limited.log).toEqual([]);
	});

	it('releases module and Static objects while leaving unused As New declarations dormant', async () => {
		const { program, log } = setup('', init, {
			modules: [
				standard('Sub RunIt()\nDialog.Hold\nUnload Dialog\nEnd Sub'),
				document(
					'Private Item As New Example\nPrivate Other As New Example\nSub Hold()\nStatic Local As New Example\nItem.Touch\nLocal.Touch\nEnd Sub',
				),
				{
					name: 'Example',
					kind: 'class',
					source:
						'Private Sub Class_Initialize()\nDebug.Print "new"\nEnd Sub\nPublic Sub Touch()\nEnd Sub\nPrivate Sub Class_Terminate()\nDebug.Print "gone"\nEnd Sub',
				},
			],
		});
		expect(await program.run('RunIt')).toMatchObject({ ok: true });
		expect(log).toEqual(['new', 'new', 'closed Dialog', 'gone', 'gone']);
	});

	it('does not dispatch arbitrary host methods, including on unselected UserForm objects', async () => {
		let calls = 0;
		const other: VbaObject = hostClass<null>({
			name: 'UserForm',
			members: {
				Unload: {
					call: () => {
						calls++;
						return EMPTY;
					},
				},
			},
		})(null);
		const { program, log } = setup('Unload Other', init, {
			globals: { Other: other },
			globalObject: other,
		});
		expect(await program.run('RunIt')).toMatchObject({ ok: false, error: { number: 445 } });
		expect(log).toEqual([]);
		expect(calls).toBe(0);
	});

	it.each([
		['Nothing', 91],
		['42', 424],
	])('rejects invalid subjects %s', async (subject, number) => {
		const { program, log } = setup('Unload ' + subject);
		expect(await program.run('RunIt')).toMatchObject({ ok: false, error: { number } });
		expect(log).toEqual([]);
	});

	it('requires host opt-in, with an explicit callback for Unload', async () => {
		const { program } = setup('Load Dialog\nUnload Dialog', init, { lazyUserForms: [] });
		expect(program.diagnostics.map((d) => d.code)).toEqual([
			'sub-or-function-not-defined',
			'sub-or-function-not-defined',
		]);
		const p = compileProgram({
			modules: [standard('Sub RunIt()\nUnload Dialog\nEnd Sub'), document(init)],
			lazyUserForms: ['Dialog'],
			documentObjects: { Dialog: hostClass({ name: 'UserForm', members: {} })(null) },
		});
		expect(await p.run('RunIt')).toMatchObject({ ok: false, error: { number: 445 } });
	});

	it.each(['Load', 'Unload Dialog, Dialog', 'Unload Other:=Dialog'])(
		'rejects invalid arguments in %s before use',
		async (body) => {
			const { program, log } = setup(body);
			expect(await program.run('RunIt')).toMatchObject({ status: 'compile' });
			expect(log).toEqual([]);
		},
	);

	it('preserves shadowing by declared procedures and constants', async () => {
		const { program, log } = setup('', init, {
			modules: [
				standard(
					'Const vbFormCode As Long = 12\nSub RunIt()\nLoad vbFormCode\nUnload 42\nEnd Sub\nSub Load(ByVal X As Long)\nDebug.Print X\nEnd Sub\nSub Unload(ByVal X As Long)\nDebug.Print X\nEnd Sub',
				),
				document(init),
			],
		});
		expect(await program.run('RunIt')).toMatchObject({ ok: true });
		expect(log).toEqual(['12', '42']);
	});
});
