// Form modules as classes on `VbForm`: the compiled program, the translation and the VBA that
// translates back from it print the same, with the object behind the form given by the host.
import { describe, expect, it } from 'vitest';
import {
	EventHub,
	hostClass,
	tempRef,
	vInt,
	vObj,
	vStr,
	type VbaObject,
} from 'vba-interpreter/runtime';
import { runVba } from '../compile/test-support/run-vba';
import type { HelperOptions } from '../helpers/index';
import type { VbaModuleInput } from '../front/project';
import { reverseModules } from '../reverse/index';
import { translateModules } from './index';
import { translateAndRun } from './test-support/run';

const FORM = `Public Answer As Long
Private Sub UserForm_Initialize()
 Debug.Print "init"
 Dialog.Answer = Dialog.Answer + 1
End Sub
Private Sub UserForm_QueryClose(Cancel As Integer, CloseMode As Integer)
 Debug.Print "query " & CloseMode
 If Answer = 99 Then Cancel = True
End Sub
Private Sub UserForm_Terminate()
 Debug.Print "term"
End Sub
Public Sub Finish()
 Unload Me
 Debug.Print "after"
End Sub`;

const project = (main: string, form = FORM): VbaModuleInput[] => [
	{ name: 'M', kind: 'standard', source: `Public Sub Main()\n${main}\nEnd Sub` },
	{ name: 'Dialog', kind: 'form', source: form },
];

const lines = (printed: readonly string[], error: unknown): string =>
	[...printed, ...(error ? [`error ${(error as { number?: number }).number}`] : [])].join('|');

type CompiledHost = NonNullable<Parameters<typeof runVba>[2]>;

/** Runs a project the three ways, which must agree, and gives what it printed. */
async function run(
	modules: VbaModuleInput[],
	compiled: () => CompiledHost = () => ({}),
	helpers: () => HelperOptions = () => ({}),
): Promise<string> {
	const first = await runVba(modules, 'Main', compiled());
	const expected = lines(first.output, first.result.error);
	const translated = await translateAndRun(modules, 'M', 'Main', {}, helpers());
	expect(lines(translated.printed, translated.error)).toBe(expected);
	const back = reverseModules(
		translated.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(back.diagnostics).toEqual([]);
	const again = back.modules.map((m) => ({ name: m.name, kind: m.kind, source: m.code }));
	expect(again.map((m) => m.kind)).toEqual(modules.map((m) => m.kind));
	const last = await runVba(again, 'Main', compiled());
	expect(last.diagnostics).toEqual(first.diagnostics);
	expect(lines(last.output, last.result.error)).toBe(expected);
	return expected;
}

describe('form modules', () => {
	it('is a class with a default instance', () => {
		const { modules, diagnostics } = translateModules(
			project('Dialog.Answer = 5', FORM.replace(/Private Sub UserForm_Terminate[^]*/, '')),
			{ sourceMap: false },
		);
		expect(diagnostics).toEqual([]);
		expect(modules[0]?.code).toContain('defaultForm(Dialog).Answer = 5;');
		expect(modules[1]?.code).toContain(`export class Dialog extends VbForm {
	constructor() {
		super('Dialog');
		Load(this);
	}

	Answer: Long = 0;`);
	});

	it('makes the default instance on first use and again after Unload', async () => {
		expect(
			await run(project('Debug.Print Dialog.Answer: Dialog.Answer = 5: Debug.Print Dialog.Answer')),
		).toBe('init| 1 | 5 ');
		expect(
			await run(
				project('Load Dialog: Dialog.Answer = 5: Unload Dialog: Debug.Print Dialog.Answer'),
			),
		).toBe('init|query 1|term|init| 1 ');
	});

	it('makes instances with New and terminates them when released', async () => {
		const form = FORM.replace(' Dialog.Answer = Dialog.Answer + 1\n', '');
		const main = `Dim f As New Dialog, g As Dialog
f.Answer = 7
Set g = New Dialog
Debug.Print g.Answer & f.Answer
Set g = Nothing
Set f = Nothing`;
		expect(await run(project(main, form))).toBe('init|init|07|term|term');
	});

	it('unloads through Me and lets QueryClose cancel', async () => {
		expect(await run(project('Dialog.Finish\nDebug.Print "next"'))).toBe(
			'init|query 1|after|term|next',
		);
		expect(await run(project('Dialog.Answer = 99: Unload Dialog: Debug.Print Dialog.Answer'))).toBe(
			'init|query 1| 99 ',
		);
	});

	it('keeps a form that is held after Unload, and loads it again', async () => {
		expect(
			await run(
				project('Dim f As Object: Set f = New Dialog: Unload f: Unload f: Load f: Set f = Nothing'),
			),
		).toBe('init|init|query 1|init|term');
	});

	it('raises 438 for a member only a host could give, 424 for Load of a value', async () => {
		expect(await run(project('Dialog.Show'))).toBe('init|error 438');
		expect(await run(project('Load 5'))).toBe('error 424');
		expect(await run(project('Load New Collection'))).toBe('error 445');
		expect(
			await run(
				project(
					'Dialog.Answer = 1',
					'Public Answer\nPrivate Sub UserForm_Initialize(): Unload Me: End Sub',
				),
			),
		).toBe('error 365');
	});

	it('gives a failed Initialize another try', async () => {
		const form = 'Private Sub UserForm_Initialize()\n Debug.Print "try"\n Err.Raise 5\nEnd Sub';
		expect(await run(project('On Error Resume Next\nLoad Dialog\nLoad Dialog', form))).toBe(
			'try|try',
		);
	});

	it('is a UserForm to TypeOf and its module to TypeName', async () => {
		const main = `Dim f As Object, d As Dialog
Set f = New Dialog
Set d = f
Debug.Print TypeName(f); TypeOf f Is Dialog; TypeOf f Is UserForm; TypeOf f Is Collection`;
		expect(await run(project(main, 'Public N'))).toBe('DialogTrueTrueFalse');
	});

	/** A form object of each side: Caption, an OK button, and Show, which raises `events`. */
	const hosts = (events: readonly string[], log: string[]) => {
		const make = hostClass<{ caption: string; hub: EventHub; self?: VbaObject }>({
			name: 'UserForm',
			members: {
				Caption: {
					get: (s) => vStr(s.caption),
					let: (s, _a, v) => void (s.caption = String((v as { v: unknown }).v)),
				},
				Resize: {
					call: (s, [w]) => ((s.caption = `${s.caption}${(w as { v: unknown }).v}`), { vt: 0 }),
				},
				OK: { get: (s) => vObj(ok(s)) },
				Show: {
					call: async (s) => {
						for (const e of events) {
							const cancel = tempRef(vInt(0));
							await s.hub.raise(s.self as VbaObject, e, [cancel]);
							log.push(`${e} ${(cancel.get() as { v: unknown }).v}`);
						}
						return { vt: 0 };
					},
				},
			},
			connect: (s, sink) => s.hub.connect(sink),
		});
		const ok = hostClass<{ caption: string }>({
			name: 'CommandButton',
			members: { Name: { get: (s) => vStr(`button of ${s.caption}`) } },
		});
		const compiled = (): CompiledHost => ({
			createUserForm: (module) => {
				log.push(`new ${module}`);
				const state = { caption: '', hub: new EventHub() } as Parameters<typeof make>[0];
				return (state.self = make(state));
			},
			unloadUserForm: (module) => (log.push(`unload ${module}`), true),
		});
		const helpers = (): HelperOptions => ({
			createUserForm: (module, raise) => {
				log.push(`new ${module}`);
				const form = {
					Caption: '',
					Resize: (w: number) => void (form.Caption = `${form.Caption}${w}`),
					OK: {
						get Name() {
							return `button of ${form.Caption}`;
						},
					},
					Show: () => {
						for (const e of events) log.push(`${e} ${raise(e, 0)[0]}`);
					},
				};
				return form;
			},
			unloadUserForm: (module) => (log.push(`unload ${module}`), true),
		});
		return [compiled, helpers] as const;
	};

	const HOSTED = `Option Explicit
Private Sub UserForm_Initialize()
 Caption = "Hello"
End Sub
Private Sub UserForm_Activate()
 Debug.Print "active " & Me.Caption; OK.Name
End Sub
Private Sub UserForm_Deactivate()
 Debug.Print "deactivate"
End Sub
Private Sub OK_Exit(ByVal Cancel As Integer)
 Cancel = 5
End Sub
Private Sub OK_Click(Cancel As Integer)
 Debug.Print "ok"
 Resize 5
 Cancel = 3
 Unload Me
End Sub`;

	it('takes members and events from the host object', async () => {
		const log: string[] = [];
		const main = `Dialog.Show
Debug.Print Dialog.Caption
With Dialog
 .Caption = "Again"
 .Resize 2
 Debug.Print .Caption; .OK.Name
End With
Dim f As Object
Set f = Dialog
Debug.Print f.Caption
f.Caption = 4
f.Resize 1
Debug.Print f.Caption`;
		const out = await run(
			project(main, HOSTED),
			...hosts(['Activate', 'OK_Exit', 'ok_click', 'Other'], log),
		);
		expect(out).toBe(
			'active Hellobutton of Hello|ok|deactivate|Hello|Again2button of Again2|Again2|41',
		);
		const side = [
			'new Dialog',
			'Activate 0',
			'OK_Exit 0',
			'unload Dialog',
			'ok_click 3',
			'Other 0',
		];
		expect(log).toEqual([...side, 'new Dialog', ...side, 'new Dialog', ...side, 'new Dialog']);
	});

	it('stores a value given to a control through its default member', async () => {
		const box = hostClass<{ text: string }>({
			name: 'TextBox',
			defaultMember: 'Value',
			members: {
				Value: {
					get: (s) => vStr(s.text),
					let: (s, _a, v) => void (s.text = String((v as { v: unknown }).v)),
				},
			},
		});
		const form = hostClass<{ box: VbaObject; width: number }>({
			name: 'UserForm',
			members: {
				Answer: { get: (s) => vObj(s.box) },
				Width: {
					get: (s) => vInt(s.width),
					let: (s, _a, v) => void (s.width = Number((v as { v: unknown }).v)),
				},
			},
		});
		const source = `Public Sub Fill()
 Answer = "bare"
 Debug.Print Answer; Me.Answer.Value
 Bump Width: Bump Me.Width: Debug.Print Width
 Width = Width + 1: Debug.Print Me.Width
End Sub
Private Sub Bump(x)
 x = x + 1
End Sub`;
		const main = `Dialog.Fill
Dialog.Answer = "qualified": Debug.Print Dialog.Answer.Value
Dim o As Object: Set o = Dialog
o.Answer = "late": Debug.Print Dialog.Answer; TypeName(Dialog.Answer)`;
		class TextBox {
			Value = '';
		}
		expect(
			await run(
				project(main, source),
				() => ({ createUserForm: () => form({ box: box({ text: '' }), width: 7 }) }),
				() => ({ createUserForm: () => ({ Answer: new TextBox(), Width: 7 }) }),
			),
		).toBe('barebare| 7 | 8 |qualified|lateTextBox');
	});

	it('assigns undeclared names without Option Explicit to the host object or a local', async () => {
		const form = `Private Sub UserForm_Initialize()
 Caption = "Hello"
 Extra = 5
 Debug.Print Caption; Extra; Me.Caption
End Sub`;
		expect(await run(project('Load Dialog', form), ...hosts([], []))).toBe('Hello 5 Hello');
	});

	it('stops at an error that leaves an event handler, whatever raised the event traps', async () => {
		const form = 'Private Sub UserForm_Click()\n Err.Raise 1000, , "bad"\nEnd Sub';
		for (const trap of ['On Error Resume Next', 'On Error GoTo Failed'])
			expect(
				await run(
					project(
						`${trap}\nDialog.Show\nDebug.Print "2"\nExit Sub\nFailed: Debug.Print "no"`,
						form,
					),
					...hosts(['Click'], []),
				),
			).toBe('error 1000');
	});

	it('keeps the designer header of an exported .frm', () => {
		const header = `VERSION 5.00
Begin {C62A69F0-16DC-11CE-9E98-00AA00574A4F} Dialog 
   Caption         =   "Dialog"
   OleObjectBlob   =   "Dialog.frx":0000
End
Attribute VB_Name = "Dialog"
Attribute VB_PredeclaredId = True
`;
		const { modules } = translateModules([{ name: 'Dialog', kind: 'form', source: header + FORM }]);
		const [back] = reverseModules(
			modules.map((m) => ({ fileName: m.fileName, source: m.code })),
		).modules;
		expect(back).toMatchObject({ kind: 'form', fileName: 'Dialog.frm' });
		expect(
			back?.code.replace(/\r\n/g, '\n').startsWith(header.replace('Dialog \n', 'Dialog\n')),
		).toBe(true);
	});
});
