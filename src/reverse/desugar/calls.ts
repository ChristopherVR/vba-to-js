// Calls with a plainer spelling: a tagged template is a call of its tag, `String.raw` is the text as
// it is written, and `Promise.all(list)` is the list, whose calls have all run.
import type * as B from '@babel/types';
import { declared, type HandFile, type Project } from './files';
import { call, find, id, rewrite } from './rewrite';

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
