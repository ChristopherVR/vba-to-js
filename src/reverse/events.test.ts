// RaiseEvent converts its arguments to the parameters of the event, whatever way their types are
// written. The lines printed are what Excel prints.
import { expect, it } from 'vitest';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';

const RAISER = `Public Event Changed(n$, ByVal c%, b As Variant, ByVal s As String)
Public Sub Go()
    Dim s As String, i As Integer
    s = "a": i = 2
    RaiseEvent Changed(s, 3.7, i, 5)
    Debug.Print s & i
    RaiseEvent Changed(5, "4", "x", True)
    On Error Resume Next
    RaiseEvent Changed(s, "q", 1, 1)
    Debug.Print Err.Number
    Err.Clear
    RaiseEvent Changed(s, 70000, 1, 1)
    Debug.Print Err.Number
End Sub
`;
const LISTENER = `Private WithEvents k As K
Public Sub Run()
    Set k = New K
    k.Go
End Sub
Private Sub k_Changed(n$, ByVal c%, b As Variant, ByVal s As String)
    Debug.Print n & c & TypeName(b) & s
    n = n & "!"
    If IsNumeric(b) Then b = b + 1
End Sub
`;
const MAIN = `Sub Main()
    Dim x As New L
    x.Run
End Sub
`;
const LINES = ['a4Integer5', 'a!3', '54StringTrue', ' 13 ', ' 6 '];
const modules = [
	{ name: 'K', kind: 'class' as const, source: RAISER },
	{ name: 'L', kind: 'class' as const, source: LISTENER },
	{ name: 'M', kind: 'standard' as const, source: MAIN },
];

it('converts the arguments of RaiseEvent, and writes the types of an event back', async () => {
	const run = await translateAndRun(modules, 'M', 'Main');
	expect(run.error).toBeNull();
	expect(run.printed).toEqual(LINES);
	const back = reverseModules(
		run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	const k = back.modules.find((m) => m.name === 'K')?.code ?? '';
	expect(k).toContain('Public Event Changed(n$, ByVal c%, b As Variant, ByVal s As String)');
});

it('writes a parameter that a DefType statement types', async () => {
	const source = `DefLng A-Z\nPublic Event Changed(ByVal n, t As Date)\n`;
	const { result } = await translateAndRun(
		[
			{ name: 'K', kind: 'class', source },
			{ name: 'M', kind: 'standard', source: 'Sub Main()\nEnd Sub\n' },
		],
		'M',
		'Main',
	);
	const back = reverseModules(
		result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(back.modules.find((m) => m.name === 'K')?.code).toContain(
		'Public Event Changed(ByVal n, t As Date)',
	);
});
