// `eval` and `new Function` of text the program holds as a constant: the text is TypeScript like the
// rest, so it is read here and takes the place of the call. Text made when the program runs stays
// refused: nothing in the output may run text as code.
import { parse, parseExpression } from '@babel/parser';
import type * as B from '@babel/types';
import { ownNamesOf } from './globals';
import type { HandFile, Project } from './files';
import { block, find, isFunction, isNode, rewrite } from './rewrite';
import { locals } from './async-names';

const PLUGINS = { plugins: ['typescript' as const] };

export function constantCode(project: Project): void {
	for (const file of project.files) {
		const own = ownNamesOf(file);
		rewrite(file.program, (n) => {
			if (n.type === 'ExpressionStatement') {
				const text = own.has('eval') ? null : evaluated(n.expression);
				const body = text === null ? null : statements(text);
				if (!body || body.every((s) => s.type === 'ExpressionStatement')) return;
				note(project, file, n);
				return block(body.map((s) => placed(s, n)));
			}
			const text = own.has('eval') ? null : evaluated(n);
			if (text !== null) {
				const body = statements(text);
				if (!body?.length || !body.every((s) => s.type === 'ExpressionStatement')) return;
				note(project, file, n);
				const all = body.map((s) => placed((s as B.ExpressionStatement).expression, n));
				return all.length === 1
					? all[0]
					: ({ type: 'SequenceExpression', expressions: all } as B.SequenceExpression);
			}
			const made = own.has('Function') ? null : construction(n);
			if (!made) return;
			// The function sees the globals only, not the names around the call.
			const inside = new Set(locals(made));
			const names = find(made, (i): i is B.Identifier => i.type === 'Identifier');
			if (names.some((i) => own.has(i.name) && !inside.has(i.name))) return;
			note(project, file, n);
			return placed(made, n);
		});
	}
}

const note = (project: Project, file: HandFile, n: B.Node): void =>
	project.note(file, n, 'Code in a constant text is translated in place of the call that runs it');

/** The text of a constant, or null. */
function constant(e: B.Node | undefined): string | null {
	if (e?.type === 'StringLiteral') return e.value;
	if (e?.type === 'TemplateLiteral' && !e.expressions.length)
		return e.quasis[0]?.value.cooked ?? null;
	if (e?.type !== 'BinaryExpression' || e.operator !== '+') return null;
	const [a, b] = [constant(e.left), constant(e.right)];
	return a === null || b === null ? null : a + b;
}

/** The text of `eval('...')`. */
const evaluated = (e: B.Node): string | null =>
	e.type === 'CallExpression' &&
	e.callee.type === 'Identifier' &&
	e.callee.name === 'eval' &&
	e.arguments.length === 1
		? constant(e.arguments[0])
		: null;

function statements(text: string): B.Statement[] | null {
	try {
		const { program } = parse(text, { ...PLUGINS, sourceType: 'script', strictMode: true });
		return program.directives.length ? null : program.body;
	} catch {
		return null;
	}
}

/** `new Function('a', 'b', 'return a + b')` as a function expression. */
function construction(e: B.Node): B.FunctionExpression | null {
	if (e.type !== 'NewExpression' && e.type !== 'CallExpression') return null;
	if (e.callee.type !== 'Identifier' || e.callee.name !== 'Function') return null;
	const parts = e.arguments.map(constant);
	if (parts.some((p) => p === null)) return null;
	const body = parts.pop() ?? '';
	try {
		// The parameters and the body are read apart, so that neither can end the function.
		parseExpression(`(${parts.join(',')}) => 0`, PLUGINS);
		parse(`(function () {\n${body}\n})`, PLUGINS);
		const f = parseExpression(`function (${parts.join(',')}\n) {\n${body}\n}`, PLUGINS);
		if (f.type !== 'FunctionExpression') return null;
		const inner = find(
			f.body,
			(n): n is B.ThisExpression => n.type === 'ThisExpression',
			(n) => !isFunction(n),
		);
		return inner.length ? null : f;
	} catch {
		return null;
	}
}

/** Nodes read from the text, as if they stood where `at` does. */
function placed<T extends B.Node>(n: T, at: B.Node): T {
	const from = at.loc ?? (at as { from?: B.SourceLocation }).from;
	const visit = (x: unknown): void => {
		if (Array.isArray(x)) return x.forEach(visit);
		if (!isNode(x)) return;
		delete x.loc;
		delete x.leadingComments;
		delete x.trailingComments;
		delete x.innerComments;
		(x as { from?: unknown }).from = from;
		for (const [key, value] of Object.entries(x))
			if (key !== 'from' && key !== 'extra' && typeof value === 'object') visit(value);
	};
	visit(n);
	return n;
}
