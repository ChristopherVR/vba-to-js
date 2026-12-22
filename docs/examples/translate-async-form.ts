import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { translateModules } from 'vba-to-js/translate';

const { modules, support } = translateModules(
	[
		{
			name: 'Dialog',
			kind: 'form',
			source: `Public Answer As String
Private Sub UserForm_Initialize()
    Caption = "Pick one"
End Sub
Private Sub OK_Click()
    Answer = "OK on " & Caption
    Me.Hide
End Sub`,
		},
		{
			name: 'Module1',
			kind: 'standard',
			source: `Public Sub Main()
    Dialog.Show
    Debug.Print Dialog.Answer
    Unload Dialog
End Sub`,
		},
	],
	{ async: true },
);
console.log(modules.map((m) => m.code).join('\n'));

const dir = mkdtempSync(join(tmpdir(), 'vba-to-js-'));
for (const file of [...modules, ...support]) writeFileSync(join(dir, file.fileName), file.code);
const at = (name: string) => pathToFileURL(join(dir, name)).href;
const helpers = await import(at('vba-helpers.js'));

type Raise = (event: string, ...args: unknown[]) => unknown[];

// The object behind each form. A real host draws it; the person using this one clicks OK later.
helpers.configureHelpers({
	debug: { print: (line: string) => console.log(line) },
	createUserForm: async (_form: string, raise: Raise) => {
		let close = () => {};
		return {
			Caption: '',
			Show: () =>
				new Promise<void>((resolve) => {
					close = resolve;
					setTimeout(() => raise('OK_Click'), 5);
				}),
			Hide: () => close(),
		};
	},
	// Whether the form was visible, so that UserForm_Deactivate runs.
	unloadUserForm: () => false,
});
const main = await import(at('Module1.ts'));
await main.Main();
rmSync(dir, { recursive: true, force: true });
