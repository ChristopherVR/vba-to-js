import { compileProgram } from 'vba-to-js/compile';
import { EMPTY, hostClass, toStr, vStr, type EventSink, type VbaObject } from 'vba-to-js/host';

interface FormState {
	caption: string;
	sink: EventSink | null;
	object?: VbaObject;
}

// The object behind each form. A real host draws it; this one clicks its OK button by itself.
// `Show` is modal: the macro waits on its Promise, and OK_Click runs meanwhile.
const makeForm = hostClass<FormState>({
	name: 'UserForm',
	members: {
		Caption: {
			get: (form) => vStr(form.caption),
			let: (form, _args, value) => {
				form.caption = toStr(value);
			},
		},
		Show: {
			call: async (form) => {
				await new Promise((resolve) => setTimeout(resolve, 1));
				if (form.object) await form.sink?.fire(form.object, 'OK_Click', []);
				return EMPTY;
			},
		},
	},
	connect: (form, sink) => {
		form.sink = sink;
		return () => {
			form.sink = null;
		};
	},
});

function createForm(): VbaObject {
	const state: FormState = { caption: '', sink: null };
	state.object = makeForm(state);
	return state.object;
}

const program = compileProgram({
	modules: [
		{
			name: 'Dialog',
			kind: 'form',
			source: `
Public Answer As String
Private Sub UserForm_Initialize()
    Caption = "Pick one"
End Sub
Private Sub OK_Click()
    Answer = "OK on " & Caption
    Unload Me
End Sub`,
		},
		{
			name: 'Module1',
			kind: 'standard',
			source: `
Sub Main()
    Dim d As New Dialog
    d.Show
    Debug.Print d.Answer
End Sub`,
		},
	],
	createUserForm: createForm,
	session: { debug: { print: (line) => console.log(line) } },
});
await program.run('Main');
program.dispose();
