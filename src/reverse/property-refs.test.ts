// What Excel asks of declarations that the translated code says in another way.
import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

function returned(source: string, kind: 'class' | 'standard'): string {
	const { modules } = translateModules([{ name: 'K', kind, source }], { sourceMap: false });
	const files = modules.map((m) => ({ fileName: m.fileName, source: m.code }));
	return reverseModules(files).modules[0]?.code ?? '';
}

it('declares the parameters of one property alike', () => {
	const code = returned(
		`Property Get Q(ByVal i As Long, j As String)
Q = i
End Property
Property Let Q(ByVal i As Long, j As String, v As Long)
j = "x"
End Property
`,
		'class',
	);
	expect(code).toContain('Property Get Q(ByVal i As Long, ByRef j As String)');
	expect(code).toContain('Property Let Q(ByVal i As Long, ByRef j As String, ByVal v As Long)');
});

it('writes a Type member named like a keyword without brackets', () => {
	const code = returned('Public Type T\n    Any As Variant\n    n As Long\nEnd Type\n', 'standard');
	expect(code).toMatch(/^\s+Any As Variant/im);
	expect(code).not.toContain('[');
});
