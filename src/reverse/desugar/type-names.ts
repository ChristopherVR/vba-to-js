// The library types a VBA project can have a class of its own for: in a hand-written file `RegExp`
// is TypeScript's, so the pass gives these names a spelling that no class can have (`types.ts`).
// It also turns `while ((m = r.exec(s)) !== null)` into a loop over `s.matchAll(r)`, as nothing in
// VBA keeps the place of the last match.
import type * as B from '@babel/types';
import type { Project } from './files';
import { find, rewrite } from './rewrite';

const LIBRARY: Readonly<Record<string, string>> = {
	RegExp: ' RegExp',
	RegExpMatchArray: ' RegExpMatch',
	RegExpExecArray: ' RegExpMatch',
};

export function libraryTypes(project: Project): void {
	const own = new Set(project.classes().map((c) => c.name));
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (n.type === 'TSBigIntKeyword') return reference(' bigint');
			if (n.type === 'TSTypeReference' && n.typeName.type === 'Identifier') {
				const name = own.has(n.typeName.name) ? undefined : LIBRARY[n.typeName.name];
				return name === undefined ? undefined : reference(name);
			}
			if (n.type === 'WhileStatement') return matchLoop(n) ?? undefined;
		});
}

const reference = (name: string): B.TSTypeReference =>
	({ type: 'TSTypeReference', typeName: { type: 'Identifier', name } }) as B.TSTypeReference;

function matchLoop(n: B.WhileStatement): B.ForOfStatement | null {
	const { test } = n;
	const nullTest =
		test.type === 'BinaryExpression' &&
		test.operator.startsWith('!=') &&
		test.right.type === 'NullLiteral';
	const e = nullTest ? test.left : test;
	if (e.type !== 'AssignmentExpression' || e.operator !== '=' || e.left.type !== 'Identifier')
		return null;
	const c = e.right;
	if (c.type !== 'CallExpression' || c.callee.type !== 'MemberExpression' || c.callee.computed)
		return null;
	const { object, property } = c.callee;
	const [text] = c.arguments;
	if (object.type !== 'Identifier' || property.type !== 'Identifier' || property.name !== 'exec')
		return null;
	if (text?.type !== 'Identifier') return null;
	// The loop must be the only one to move the expression on, over a text that stays the same.
	const uses = find(n.body, (i): i is B.Identifier => i.type === 'Identifier').map((i) => i.name);
	if (uses.includes(object.name) || changes(n.body, text.name)) return null;
	const all = {
		...c,
		callee: { ...c.callee, object: text, property: { ...property, name: 'matchAll' } },
		arguments: [object],
	};
	return {
		...n,
		type: 'ForOfStatement',
		left: e.left,
		right: all,
		await: false,
	} as unknown as B.ForOfStatement;
}

const changes = (body: B.Node, name: string): boolean =>
	find(
		body,
		(n): n is B.AssignmentExpression =>
			n.type === 'AssignmentExpression' && n.left.type === 'Identifier' && n.left.name === name,
	).length > 0;
