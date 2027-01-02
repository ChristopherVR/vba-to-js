// `if (x.post)` and `typeof x.post`, where nothing tells what `x` is and some class has a method
// `post`: VBA would call the method, so the class of the object is asked first.
import type { ExpressionWriter } from '../expressions';
import { vbaIdentifier } from '../own-names';
import { P } from '../support-procedure';
import { stringOut } from '../syntax';

/** The procedures of TsSupport that ask for a method, by what they give. */
export const ASKS: Readonly<Record<string, string>> = {
	IsThere: 'Boolean',
	TypeOfMember: 'String',
};

/** Gives TsSupport the methods that the classes of the program have. */
export function provideAsked(x: ExpressionWriter): void {
	const { support } = x.ctx.generated;
	support.provide('HasMethod', () => {
		const { program } = x.ctx;
		const cases = [...program.classes.values()].flatMap((c) => {
			const names = [...c.members].flatMap(([name, m]) => (m.kind === 'method' ? [name] : []));
			if (!names.length || !program.classDeclaration(c.name)) return [];
			const list = stringOut(`,${names.join(',')},`).text;
			const cls = stringOut(vbaIdentifier(c.name)).text;
			return [`\t\tCase ${cls}: HasMethod = InStr(${list}, "," & LCase$(key) & ",") > 0`];
		});
		return P(
			[],
			`' Whether the class of an object has a method of this name.
Private Function HasMethod(ByVal value As Variant, ByVal key As String) As Boolean
	Select Case TypeName(value)
${cases.join('\n')}
	End Select
End Function`,
		);
	});
}
