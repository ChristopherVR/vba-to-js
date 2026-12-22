import { describe, expect, it } from 'vitest';
import { compileProgram, type CompileOptions } from './compile';
import { EventHub, hostClass, vStr, type VbaObject } from 'vba-interpreter/runtime';

const FORM = `Public Answer As Long
Private Sub UserForm_Initialize()
 Log "init"
 Dialog.Answer = 1
End Sub
Private Sub UserForm_QueryClose(Cancel As Integer, CloseMode As Integer)
 Log "query " & CloseMode
 If Answer = 99 Then Cancel = True
End Sub
Private Sub UserForm_Terminate()
 Log "term"
End Sub
Public Sub Finish()
 Unload Me
 Log "after"
End Sub`;

async function run(main: string, form = FORM, options: Partial<CompileOptions> = {}) {
	const program = compileProgram({
		modules: [
			{
				name: 'M',
				kind: 'standard',
				source: `Private out As String\nPublic Sub Log(ByVal s As String): out = out & s & ";": End Sub\nFunction Main() As String\n${main}\nMain = out\nEnd Function`,
			},
			{ name: 'Dialog', kind: 'form', source: form },
		],
		...options,
	});
	const r = await program.run('Main');
	return r.status === 'completed' && r.value ? (r.value as { v: unknown }).v : r;
}

describe('form modules', () => {
	it('has a default instance, made on first use and dropped by Unload', async () => {
		expect(await run('Log Dialog.Answer: Dialog.Answer = 5: Log Dialog.Answer')).toBe('init;1;5;');
		expect(await run('Load Dialog: Dialog.Answer = 5: Unload Dialog: Log Dialog.Answer')).toBe(
			'init;query 1;term;init;1;',
		);
	});

	it('makes instances with New and terminates them when released', async () => {
		expect(
			await run(
				'Dim f As New Dialog, g As Dialog: f.Answer = 7: Set g = New Dialog: Log g.Answer & f.Answer: Set g = Nothing: Set f = Nothing',
				FORM.replace(' Dialog.Answer = 1\n', ''),
			),
		).toBe('init;init;07;term;term;');
	});

	it('unloads through Me and lets QueryClose cancel', async () => {
		expect(await run('Dialog.Finish')).toBe('init;query 1;after;term;');
		expect(await run('Dialog.Answer = 99: Unload Dialog: Log Dialog.Answer')).toBe(
			'init;query 1;99;',
		);
	});

	it('keeps a form that is held after Unload, and loads it again', async () => {
		expect(
			await run('Dim f As Object: Set f = New Dialog: Unload f: Unload f: Load f: Set f = Nothing'),
		).toBe('init;init;query 1;init;term;');
	});

	it('raises 438 for a member only a host could give, 424 for Load of a value', async () => {
		expect(await run('Dialog.Show')).toMatchObject({ error: { number: 438 } });
		expect(await run('Load 5')).toMatchObject({ error: { number: 424 } });
	});

	it('gives a failed Initialize another try', async () => {
		const source = 'Private Sub UserForm_Initialize()\n Log "try"\n Err.Raise 5\nEnd Sub';
		expect(await run('On Error Resume Next: Load Dialog: Load Dialog', source)).toBe('try;try;');
	});

	it('is a UserForm to TypeOf and its module to TypeName', async () => {
		expect(
			await run(
				'Dim f As Object: Set f = New Dialog: Log TypeName(f): Log TypeOf f Is Dialog: Log TypeOf f Is UserForm: Log TypeOf f Is Collection',
				'',
			),
		).toBe('Dialog;True;True;False;');
	});

	it('runs the events of a modal Show inside it, one after the other', async () => {
		const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
		const make = hostClass<EventHub>({
			name: 'UserForm',
			members: {
				Show: {
					call: async (hub) => {
						await wait(1);
						// The host closes the form without waiting for what its events run.
						hub.raise(NONE, 'Click', []).catch(() => undefined);
						await wait(1);
						hub.raise(NONE, 'OK_Click', []).catch(() => undefined);
						return { vt: 0 };
					},
				},
				Pause: { call: async () => (await wait(5), { vt: 0 }) },
			},
			connect: (hub, sink) => hub.connect(sink),
		});
		const NONE = make(new EventHub());
		const source = `Private Sub UserForm_Click()
 Log "a": Me.Pause: Log "b"
End Sub
Private Sub OK_Click()
 Log "c": Me.Pause: Log "d"
End Sub`;
		const options = { createUserForm: () => make(new EventHub()) };
		expect(await run('Log "1": Dialog.Show: Log "2"', source, options)).toBe('1;a;c;d;b;2;');
		const failing = source.replace('Log "b"', 'Err.Raise 1000, , "bad"');
		expect(await run('On Error Resume Next: Dialog.Show: Log "2"', failing, options)).toMatchObject(
			{ error: { number: 1000 } },
		);
		const spinning = source.replace('Me.Pause', 'Do: Loop');
		expect(
			await run('Dialog.Show', spinning, { ...options, limits: { maxSteps: 5000 } }),
		).toMatchObject({ status: 'limit' });
	});

	it('takes members and events from the host object', async () => {
		const seen: string[] = [];
		const make = hostClass<{ caption: string; hub: EventHub; self?: VbaObject }>({
			name: 'UserForm',
			members: {
				Caption: {
					get: (s) => vStr(s.caption),
					let: (s, _a, v) => void (s.caption = String((v as { v: unknown }).v)),
				},
				Show: {
					call: async (s) => {
						await s.hub.raise(s.self as VbaObject, 'Activate', []);
						await s.hub.raise(s.self as VbaObject, 'OK_Click', []);
						return { vt: 0 };
					},
				},
			},
			connect: (s, sink) => s.hub.connect(sink),
		});
		const hubs: EventHub[] = [];
		const source = `Option Explicit
Private Sub UserForm_Initialize()
 Caption = "Hello"
End Sub
Private Sub UserForm_Activate()
 Log "active " & Me.Caption
End Sub
Private Sub OK_Click()
 Log "ok"
 Unload Me
End Sub`;
		const out = await run('Dialog.Show: Log Dialog.Caption', source, {
			createUserForm: (module) => {
				const state = { caption: '', hub: new EventHub() } as Parameters<typeof make>[0];
				hubs.push(state.hub);
				seen.push(module);
				return (state.self = make(state));
			},
			unloadUserForm: (module) => (seen.push(`unload ${module}`), true),
		});
		expect(out).toBe('active Hello;ok;Hello;');
		expect(seen).toEqual(['Dialog', 'unload Dialog', 'Dialog']);
		expect(hubs.map((h) => h.size)).toEqual([0, 1]);
	});

	it('lists the loaded forms in UserForms, which adds one by its name', async () => {
		const quiet = 'Public Tag As String';
		expect(
			await run(
				`Log UserForms.Count: Load Dialog: Dialog.Tag = "x"
Dim f As Object: Set f = UserForms.Add("dialog"): f.Tag = "y"
Log UserForms.Count & UserForms(0).Tag & UserForms.Item(1).Tag
Dim g: For Each g In UserForms: Log TypeName(g): Next: Set g = Nothing
Set f = Nothing: Log UserForms.Count
Unload UserForms(0): Log UserForms.Count`,
				quiet,
			),
		).toBe('0;2xy;Dialog;Dialog;1;0;');
		expect(await run('UserForms.Add "Nope"', quiet)).toMatchObject({ error: { number: 424 } });
		expect(await run('Log TypeName(UserForms(0))', quiet)).toMatchObject({ error: { number: 9 } });
	});
});
