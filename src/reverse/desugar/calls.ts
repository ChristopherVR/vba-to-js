// Calls with a plainer spelling: a tagged template is a call of its tag, `String.raw` is the text as
// it is written, and `Promise.all(list)` is the list, whose calls have all run.
import type * as B from '@babel/types';
import { declared, type HandFile, type Project } from './files';
import { call, find, id, rewrite } from './rewrite';

/** Objects made where one of their members is used, `new Counter().next()`. */
const receivers = new WeakSet<B.Node>();

export const isReceiver = (e: B.NewExpression): boolean => receivers.has(e);

const bare = (e: B.Node): B.Node =>
	e.type === 'ParenthesizedExpression' || e.type === 'TSNonNullExpression' ? bare(e.expression) : e;

/** Finds them, once every pass has written what it writes. */
export function madeReceivers({ files }: Project): void {
	for (const { program } of files)
		rewrite(program, (n) => {
			if (n.type !== 'MemberExpression' && n.type !== 'OptionalMemberExpression') return;
			const object = bare(n.object);
			if (object.type === 'NewExpression') receivers.add(object);
		});
}

/** `rows[i]![0]! += 1` stores in `rows[i][0]`: a target says nothing with its `!`. */
export function plainTargets({ files }: Project): void {
	const plain = <T extends B.Node>(e: T): T => {
		if (e.type === 'TSNonNullExpression') return plain(e.expression) as B.Node as T;
		if (e.type === 'MemberExpression') e.object = plain(e.object);
		return e;
	};
	for (const { program } of files)
		rewrite(program, (n) => {
			if (n.type === 'AssignmentExpression') n.left = plain(n.left);
			else if (n.type === 'UpdateExpression') n.argument = plain(n.argument);
		});
}

export function plainCalls(project: Project): void {
	for (const file of project.files) {
		rewrite(file.program, (n) => {
			if (n.type === 'TaggedTemplateExpression') return tagged(project, file, n);
			if (n.type !== 'CallExpression') return;
			const { callee, arguments: args } = n as B.CallExpression;
			if (callee.type !== 'MemberExpression' || callee.computed) return;
			if (callee.object.type !== 'Identifier' || callee.object.name !== 'Promise') return;
			if (callee.property.type !== 'Identifier' || args[0]?.type === 'SpreadElement') return;
			const { name } = callee.property;
			if (name === 'resolve') return (args[0] as B.Expression) ?? id('undefined');
			return name === 'all' && args[0] ? (args[0] as B.Expression) : undefined;
		});
	}
}

function tagged(
	project: Project,
	file: HandFile,
	{ tag, quasi }: B.TaggedTemplateExpression,
): B.Expression | undefined {
	if (
		tag.type === 'MemberExpression' &&
		tag.object.type === 'Identifier' &&
		tag.object.name === 'String' &&
		tag.property.type === 'Identifier' &&
		tag.property.name === 'raw'
	)
		return {
			...quasi,
			quasis: quasi.quasis.map((q) => ({ ...q, value: { raw: q.value.raw, cooked: q.value.raw } })),
		};
	if (tag.type !== 'Identifier' || readsRaw(file, tag.name)) return undefined;
	project.note(file, tag, 'A tagged template is a call of the tag with the strings and the values');
	const strings = {
		type: 'ArrayExpression',
		elements: quasi.quasis.map((q) => ({
			type: 'StringLiteral',
			value: q.value.cooked ?? q.value.raw,
		})),
	};
	return call(tag, [strings as B.ArrayExpression, ...(quasi.expressions as B.Expression[])]);
}

/** Whether the tag reads `strings.raw`, which an array of the strings does not have. */
function readsRaw({ program }: HandFile, name: string): boolean {
	const own = program.body
		.map(declared)
		.find((d) => d.type === 'FunctionDeclaration' && d.id?.name === name);
	return (
		find(
			own,
			(n): n is B.MemberExpression =>
				n.type === 'MemberExpression' &&
				n.property.type === 'Identifier' &&
				n.property.name === 'raw',
		).length > 0
	);
}
