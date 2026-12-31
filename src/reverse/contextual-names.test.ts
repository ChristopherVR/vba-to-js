// Words with a meaning of their own in some places are names in Excel all the same, and Excel refuses
// them in brackets: `Dim step As Long` compiles and `Dim [step] As Long` does not.
import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const back = (source: string) => {
	const { modules } = translateModules([{ name: 'M', kind: 'standard', source }], { sourceMap: false });
	return reverseModules(modules.map((m) => ({ fileName: m.fileName, source: m.code })));
};

it.each(['step', 'lib', 'ptrsafe', 'property'])('writes the name %s as it is', async (name) => {
	const { modules } = back(`Dim ${name} As Long
Function Twice(ByVal ${name} As Long) As Long
    Twice = ${name} * 2
End Function
Sub Main()
    For ${name} = 1 To 3 Step 1
    Next ${name}
    Debug.Print ${name}, Twice(${name}:=${name})
End Sub
`);
	const code = modules.map((m) => m.code).join('\n');
	expect(code).not.toContain('[');
	// \`Private property\` would start a property procedure.
	expect(code).toContain(`${name === 'property' ? 'Dim' : 'Private'} ${name} As Long`);
	expect((await runVba(modules, 'M.Main')).error).toBeNull();
});

it('keeps the brackets of Array without items, which Excel needs', () => {
	const { modules } = back(`Function None() As Variant
    None = Array()
End Function
`);
	expect(modules[0]?.code).toMatch(/None = (?:VBA\.Array|Array\(\))/);
});
