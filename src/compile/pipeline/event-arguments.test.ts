// RaiseEvent converts its arguments to the types of the event's parameters before a handler runs,
// and when there is none. The lines printed are what Excel prints.
import { describe, expect, it } from 'vitest';
import { DEBUGGED, printed } from '../test-support/run-vba';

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

describe.each([
	['an ordinary build', {}],
	['a debug build', DEBUGGED],
])('RaiseEvent in %s', (_, options) => {
	it('converts what it is given', async () => {
		expect(await printed(modules, options)).toEqual(LINES);
	});

	it('fails where no handler is connected', async () => {
		const source = `Public Event Changed(ByVal c%)
Public Sub Go()
    On Error Resume Next
    RaiseEvent Changed("q")
    Debug.Print Err.Number
End Sub
`;
		const main = 'Sub Main()\n    Dim x As New K\n    x.Go\nEnd Sub\n';
		const lines = await printed(
			[
				{ name: 'K', kind: 'class', source },
				{ name: 'M', kind: 'standard', source: main },
			],
			options,
		);
		expect(lines).toEqual([' 13 ']);
	});
});
