import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModule } from './index';
import { runVba } from './test-support/execute';

const fixture = `Option Explicit
DefInt I-K
DefStr S
Private count&
Static Function Sequence$(ByVal increment%)
    Dim i, s, j As Double
    count = count + increment
    i = i + 1
    j = j + 0.5
    s = s & "x"
    Sequence = s & CStr(i) & CStr(count) & CStr(j)
End Function
Function SName()
    SName = 42
End Function
Sub Main()
    Dim a&, b%, c#, d$, e!, f@
    If True Then
        Static seen&
        seen = seen + 1
    End If
    Rem a normal comment
    Rem @vba retained as a comment
    Debug.Print Sequence(3)
    Debug.Print Sequence(2): Rem after a colon
    Debug.Print TypeName(SName())
End Sub`;

it.each([true, false])(
	'keeps static storage, suffixes and default types when pragmas survive: %s',
	async (keepComments) => {
		const project = translateModules([{ kind: 'standard', name: 'Names', source: fixture }]);
		expect(project.diagnostics).toEqual([]);
		const module = project.modules[0]!;
		const source = keepComments ? module.code : module.code.replace(/^\s*\/\/.*$/gm, '');
		const back = reverseModule({ fileName: module.fileName, source });
		expect(back.diagnostics, source).toEqual([]);
		expect(back.code).toContain('Static Function Sequence$(ByVal increment%)');
		expect(back.code).toContain('Private count&');
		for (const name of ['a&', 'b%', 'c#', 'd$', 'e!', 'f@'])
			expect(back.code).toContain('Dim ' + name);
		expect(back.code).toContain('Dim j As Double');
		expect(back.code).toContain('Static seen&');
		if (keepComments) {
			expect(back.code).toMatch(/If True Then\s+Static seen&/);
			expect(back.code).toContain("' a normal comment");
			expect(back.code).toMatch(/'\s+@vba retained as a comment/);
			expect(back.code).toContain("' after a colon");
		}
		expect(back.code).toContain(keepComments ? 'Dim i\r\n' : 'Dim i As Integer');
		expect(back.code).toContain(
			keepComments ? 'Function SName()\r\n' : 'Function SName() As String',
		);
		expect(await runVba([back], 'Main'), back.code).toEqual({
			lines: ['x130.5', 'xx251', 'String'],
			error: null,
		});
	},
);

it('uses explicit types where edited Def statements no longer cover the declaration', async () => {
	const module = translateModules([{ kind: 'standard', name: 'Names', source: fixture }])
		.modules[0]!;
	const source = module.code.replace('DefInt I-K', 'DefDbl I-K').replace('DefStr S', 'DefStr T');
	const back = reverseModule({ fileName: module.fileName, source });
	expect(back.diagnostics, source).toEqual([]);
	expect(back.code).toContain('DefDbl I-K');
	expect(back.code).toContain('Dim i As Integer');
	expect(back.code).toContain('Dim s As String');
	expect(back.code).toContain('Function SName() As String');
	expect(await runVba([back], 'Main'), back.code).toEqual({
		lines: ['x130.5', 'xx251', 'String'],
		error: null,
	});
});
