// Forms in an asynchronous translation: the host makes, shows and unloads their objects with
// Promises, their handlers wait, and the objects they hold are still counted.
import { expect, it } from 'vitest';
import { VbaRuntimeError } from 'vba-interpreter/runtime';
import type { VbaModuleInput } from '../../front/project';
import { configureHelpers, type HelperOptions } from '../../helpers/index';
import { reverseModules } from '../../reverse/index';
import { translateModules } from '../index';
import { loadTranslated } from '../test-support/load';
import { outcome } from '../test-support/programs';
import { translateAndRun } from '../test-support/run';

const later = <T>(value: T): Promise<T> => new Promise((done) => setTimeout(() => done(value), 1));

const TRACE: VbaModuleInput = {
	name: 'Trace',
	kind: 'class',
	source: `Public Tag As String
Private Sub Class_Terminate()
 Debug.Print "bye " & Tag
 Remote.Tick
 Debug.Print "gone " & Tag
End Sub`,
};

const project = (main: string, form: string): VbaModuleInput[] => [
	{ name: 'M', kind: 'standard', source: `Public Sub Main()\n${main}\nEnd Sub` },
	{ name: 'Dialog', kind: 'form', source: form },
	TRACE,
];

type Raise = (event: string, ...args: unknown[]) => unknown[];

/** A host whose form objects come later, and whose `Show` raises `events` one after the other. */
function hosted(events: readonly string[], awaits = true) {
	const log: string[] = [];
	const options: HelperOptions = {
		createUserForm: (module, raise: Raise) => {
			log.push(`create ${module}`);
			const form = {
				Caption: '',
				Show: async () => {
					for (const e of events) {
						const given = raise(e, 0);
						log.push(`${e} ${(awaits ? await given : given)[0]}`);
					}
					log.push('shown');
				},
			};
			return later(form);
		},
		unloadUserForm: (module) => (log.push(`unload ${module}`), later(true)),
	};
	return { log, options };
}

const translation = { async: true, hostGlobals: ['Remote'] };
const remote = () => ({
	Remote: {
		Tick: () => later(undefined),
		Fail: () => later(null).then(() => Promise.reject(new VbaRuntimeError(1004))),
	},
});

const run = (modules: VbaModuleInput[], options: HelperOptions) =>
	translateAndRun(modules, 'M', 'Main', remote(), options, translation);

const FORM = `Private t As Trace
Private Sub UserForm_Initialize()
 Remote.Tick
 Set t = New Trace
 t.Tag = "field"
 Caption = "made"
End Sub
Private Sub OK_Click(Cancel As Integer)
 Dim u As New Trace
 u.Tag = "click"
 Remote.Tick
 Cancel = 7
End Sub
Private Sub Other_Click(Cancel As Integer)
 Remote.Tick
 Unload Me
 Debug.Print "unloaded"
End Sub
Private Sub UserForm_QueryClose(Cancel As Integer, CloseMode As Integer)
 Remote.Tick
 Debug.Print "query " & Caption
End Sub
Private Sub UserForm_Deactivate()
 Remote.Tick
 Debug.Print "deactivate"
End Sub
Private Sub UserForm_Terminate()
 Remote.Tick
 Debug.Print "form"
End Sub`;

it('awaits the object, the handlers and the end of a form', async () => {
	const { log, options } = hosted(['OK_Click', 'Other_Click']);
	const { printed, error } = await run(project('Dialog.Show\nDebug.Print "next"', FORM), options);
	expect(outcome(printed, error).split('\n')).toEqual([
		// What a handler drops ends with the statement that called the host, as in the compiled one.
		...['query made', 'deactivate', 'unloaded', 'form', 'bye field', 'gone field'],
		...['bye click', 'gone click', 'next'],
	]);
	expect(log).toEqual(['create Dialog', 'OK_Click 7', 'unload Dialog', 'Other_Click 0', 'shown']);
});

it('ends Show after its handlers when the host does not await them', async () => {
	const { log, options } = hosted(['OK_Click', 'Other_Click'], false);
	const { printed, error } = await run(project('Dialog.Show\nDebug.Print "next"', FORM), options);
	expect(error).toBeNull();
	expect(printed.at(-1)).toBe('next');
	expect(printed).toContain('unloaded');
	expect(log).toContain('shown');
});

it('stops at an error that rejects in a handler, whatever the caller traps', async () => {
	const form = `Private Sub OK_Click(Cancel As Integer)
 Dim u As New Trace
 u.Tag = "click"
 Remote.Fail
End Sub`;
	const main = 'On Error Resume Next\nDialog.Show\nDebug.Print "not here"';
	for (const awaits of [true, false]) {
		const { printed, error } = await run(project(main, form), hosted(['OK_Click'], awaits).options);
		expect(outcome(printed, error)).toBe('bye click\ngone click\nerror 1004');
	}
});

it('traps what creating, loading and unloading a form reject with', async () => {
	const reject = () => later(null).then(() => Promise.reject(new VbaRuntimeError(1005)));
	const main = `On Error Resume Next
Load Dialog
Debug.Print Err.Number
Err.Clear
Dim f As Dialog
Set f = New Dialog
Debug.Print Err.Number; f Is Nothing`;
	const made = await run(project(main, 'Public A As Long'), { createUserForm: reject });
	expect(outcome(made.printed, made.error)).toBe(' 1005 \n 1005 True');
	const closing = `On Error Resume Next
Dialog.A = 5
Unload Dialog
Debug.Print Err.Number; Dialog.A`;
	const unloaded = await run(project(closing, 'Public A As Long'), {
		createUserForm: () => later({}),
		unloadUserForm: reject,
	});
	expect(outcome(unloaded.printed, unloaded.error)).toBe(' 1005  5 ');
});

it('stops everything at End in a handler that waited', async () => {
	const form = `Private Sub OK_Click(Cancel As Integer)
 Dim u As New Trace
 u.Tag = "click"
 Remote.Tick
 End
End Sub`;
	const main = 'Dim t As New Trace\nt.Tag = "main"\nDialog.Show\nDebug.Print "not here"';
	const { printed, error } = await run(project(main, form), hosted(['OK_Click']).options);
	expect(printed).toEqual([]);
	expect(String(error)).toContain('end');
});

it('counts across a Promise that rejects in nested calls', async () => {
	const main = `On Error Resume Next
Deep 2
Debug.Print Err.Number
Dim t As New Trace
t.Tag = "last"
End Sub
Private Sub Deep(ByVal n As Long)
Dim t As New Trace
t.Tag = CStr(n)
If n = 0 Then Remote.Fail
Deep n - 1
Debug.Print "not here"`;
	const { printed, error } = await run(project(main, ''), {});
	expect(outcome(printed, error).split('\n')).toEqual([
		...['bye 0', 'gone 0', 'bye 1', 'gone 1', 'bye 2', 'gone 2', ' 1004 '],
		...['bye last', 'gone last'],
	]);
});

it('raises error 445 in synchronous code for a form object that comes later', async () => {
	const modules = project('Load Dialog', 'Public A As Long').slice(0, 2);
	const { error } = await translateAndRun(modules, 'M', 'Main', {}, hosted([]).options);
	expect(error).toMatchObject({ number: 445 });
});

it('has the exact members of a form and of its procedures that wait', async () => {
	const modules: VbaModuleInput[] = [
		{
			name: 'M',
			kind: 'standard',
			source: `Public Function Total(ByVal by As Currency) As Currency
 Dim f As New Dialog
 Remote.Tick
 f.Add by
 Total = f.Sum
End Function
Public Function Big() As LongLong
 Remote.Tick
 Big = CLngLng("9007199254740993")
End Function
Public Function Pure() As LongLong
 Pure = CLngLng("9007199254740993")
End Function
Public Function Make() As Dialog
 Set Make = New Dialog
 Make.Add CCur("900000000000000.0001")
End Function`,
		},
		{
			name: 'Dialog',
			kind: 'form',
			source: `Private n As Currency
Public Sub Add(ByVal by As Currency)
 n = n + by
End Sub
Public Property Get Sum() As Currency
 Remote.Tick
 Sum = n
End Property
Private Sub UserForm_Terminate()
 Debug.Print "form"
End Sub`,
		},
	];
	const printed: string[] = [];
	configureHelpers({
		debug: { print: (line) => void printed.push(line) },
		createUserForm: () => later({}),
	});
	const { exported } = await loadTranslated(
		modules,
		{ ...translation, exactNumbers: 'bigint' },
		remote(),
	);
	const { exact } = exported.M;
	expect(exact.Pure()).toBe(9007199254740993n);
	expect(await exact.Big()).toBe(9007199254740993n);
	expect(await exact.Total('900000000000000.0001')).toBe('900000000000000.0001');
	expect(printed).toEqual(['form']);
	const form = await exported.M.Make();
	expect(await form.exact.get_Sum()).toBe('900000000000000.0001');
});

it('gives the object of a form exact numbers', async () => {
	const form = `Public Sub Fill()
 Caption = CCur("900000000000000.0001")
 Me.Limit = CLngLng("9007199254740993")
 Resize CCur("900000000000000.0002")
End Sub`;
	for (const async of [false, true]) {
		const seen: unknown[] = [];
		const object = {
			Caption: undefined as unknown,
			Limit: undefined as unknown,
			Resize: (n: unknown) => void seen.push(object.Caption, object.Limit, n),
		};
		const { error } = await translateAndRun(
			project('Dialog.Fill\nDialog.Resize CCur("0.5")', form).slice(0, 2),
			'M',
			'Main',
			{},
			{ createUserForm: () => (async ? (later(object) as never) : object) },
			{ async, exactNumbers: 'bigint' },
		);
		expect(error).toBeNull();
		const kept = ['900000000000000.0001', 9007199254740993n];
		expect(seen).toEqual([...kept, '900000000000000.0002', ...kept, '0.5']);
	}
});

it('awaits the members of the object behind a form', async () => {
	const log: string[] = [];
	const values: Record<string, unknown> = { Caption: 'first' };
	const box = {
		get Value() {
			return later('text');
		},
		let_Value: (v: unknown) => later(null).then(() => void log.push(`box ${v}`)),
	};
	const object = {
		get Caption() {
			return later(values.Caption);
		},
		let_Caption: (v: unknown) =>
			later(null).then(() => {
				values.Caption = v;
				log.push(`caption ${v}`);
			}),
		get Box() {
			return later(box);
		},
		Move: (n: number) => later(n * 2),
	};
	const form = `Public Sub Fill()
 Debug.Print Caption; Me.Caption
 Me.Caption = "second"
 Debug.Print Caption
 Caption = "bare"
 Box = "inner"
 Debug.Print Box; Move(4)
End Sub`;
	const main = `Dialog.Fill
Dialog.Caption = "third"
Dialog.Box = "outer"
Debug.Print Dialog.Caption; Dialog.Box; Dialog.Move(5)
Dim o As Object
Set o = Dialog
o.Caption = "late"
o.Box = "late box"
Debug.Print o.Caption`;
	const { printed, error } = await run(project(main, form), {
		createUserForm: () => later(object),
	});
	expect(outcome(printed, error).split('\n')).toEqual([
		...['firstfirst', 'second', 'text 8 ', 'thirdtext 10 ', 'late'],
	]);
	expect(log).toEqual([
		...[
			'caption second',
			'caption bare',
			'box inner',
			'caption third',
			'box outer',
			'caption late',
		],
		'box late box',
	]);
});

it('translates back to the form VBA had', () => {
	const modules = project('Dialog.Show\nLoad Dialog\nDim f As New Dialog\nUnload f', FORM);
	const back = (async: boolean) => {
		const { modules: written } = translateModules(modules, { ...translation, async });
		const out = reverseModules(written.map((m) => ({ fileName: m.fileName, source: m.code })));
		expect(out.diagnostics).toEqual([]);
		return out.modules.map((m) => [m.fileName, m.code]);
	};
	expect(back(true)).toEqual(back(false));
	expect(back(true)[1]?.[1]).toContain('Private Sub UserForm_Initialize()');
});
