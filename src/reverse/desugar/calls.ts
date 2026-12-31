// Calls with a plainer spelling: a tagged template is a call of its tag, `String.raw` is the text as
// it is written, and `Promise.all(list)` is the list, whose calls have all run.
import type * as B from '@babel/types';
import { declared, type HandFile, type Project } from './files';
import { call, find, id, rewrite, typed } from './rewrite';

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

/** The tags that get the raw texts, as `strings.raw` is all that they read of them. */
type RawTags = ReadonlySet<string>;

/** Makes `strings.raw` of a tag its first argument, where the texts it gets can say the same. */
function rawTags({ files }: Project): RawTags {
	const out = new Set<string>();
	const calls = files.flatMap(({ program }) =>
		find(
			program,
			(n): n is B.TaggedTemplateExpression => n.type === 'TaggedTemplateExpression',
		).map(({ tag, quasi }) => ({ name: tag.type === 'Identifier' ? tag.name : '', quasi })),
	);
	for (const s of files.flatMap(({ program }) => program.body)) {
		const d = declared(s);
		const [p] = d.type === 'FunctionDeclaration' ? d.params : [];
		if (d.type !== 'FunctionDeclaration' || !d.id || p?.type !== 'Identifier') continue;
		const { name } = d.id;
		const isRaw = (n: B.Node): n is B.MemberExpression =>
			n.type === 'MemberExpression' &&
			!n.computed &&
			n.object.type === 'Identifier' &&
			n.object.name === p.name &&
			n.property.type === 'Identifier' &&
			n.property.name === 'raw';
		const raw = find(d.body, isRaw).length;
		const uses = find(
			d.body,
			(n): n is B.Identifier => n.type === 'Identifier' && n.name === p.name,
		).length;
		const isSame = calls
			.filter((c) => c.name === name)
			.every((c) => c.quasi.quasis.every((q) => q.value.raw === q.value.cooked));
		if (!raw || (uses > raw && !isSame)) continue;
		rewrite(d.body, (n) => (isRaw(n) ? n.object : undefined));
		p.typeAnnotation = typed({
			type: 'TSArrayType',
			elementType: { type: 'TSStringKeyword' },
		} as B.TSArrayType);
		if (uses === raw) out.add(name);
	}
	return out;
}

export function plainCalls(project: Project): void {
	const raw = rawTags(project);
	for (const file of project.files) {
		rewrite(file.program, (n) => {
			if (n.type === 'TaggedTemplateExpression') return tagged(project, file, n, raw);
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
	raw: RawTags,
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
			value: raw.has(tag.name) ? q.value.raw : (q.value.cooked ?? q.value.raw),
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
