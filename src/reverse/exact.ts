// The `exact` members (`src/translate/exact.ts`) are for JavaScript callers only and say nothing
// in VBA: they go before anything reads the file.
import type * as B from '@babel/types';
import { EXACT_MEMBERS } from '../bridge/names';

/** Whether a class holds the exact members of a module. */
const holdsExact = (s: B.Node): s is B.ClassDeclaration =>
	s.type === 'ClassDeclaration' &&
	s.body.body.some(
		(m) =>
			m.type === 'ClassProperty' &&
			m.static &&
			m.key.type === 'StringLiteral' &&
			m.key.value === EXACT_MEMBERS,
	);

const declarationOf = (s: B.Statement): B.Node =>
	s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;

/** Takes the exact members out of a parsed file. */
export function dropExactMembers(program: B.Program | null | undefined): void {
	if (!program) return;
	const holders = new Set<string>();
	for (const s of program.body) {
		const d = declarationOf(s);
		if (holdsExact(d) && d.id) holders.add(d.id.name);
	}
	if (!holders.size) return;
	const makesHolder = (e: B.Node | null | undefined): boolean =>
		e?.type === 'NewExpression' && e.callee.type === 'Identifier' && holders.has(e.callee.name);
	program.body = program.body.filter((s) => {
		const d = declarationOf(s);
		if (d.type === 'VariableDeclaration') return !makesHolder(d.declarations[0]?.init);
		return !holdsExact(d);
	});
	for (const s of program.body) {
		const d = declarationOf(s);
		if (d.type !== 'ClassDeclaration') continue;
		d.body.body = d.body.body.filter((m) => {
			const only = m.type === 'ClassMethod' && m.kind === 'get' ? m.body.body[0] : undefined;
			return !(only?.type === 'ReturnStatement' && makesHolder(only.argument));
		});
	}
}
