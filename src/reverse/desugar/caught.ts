// What a program with error objects says about the ones it catches. A caught value is unknown to
// TypeScript and a Variant in VBA; its `message` and `name` are those of an error, and where
// `e instanceof NotFound` has been asked, its members are those of the class.
import type * as B from '@babel/types';
import type { Project } from './files';
import { find, id, isFunction, rewrite, variable } from './rewrite';

const PARTS: ReadonlySet<string> = new Set(['message', 'name', 'stack', 'cause']);

/** `{ message } = e` of a declaration. */
const isPatternOf =
	(name: string) =>
	(n: B.Node): n is B.VariableDeclarator =>
		n.type === 'VariableDeclarator' && n.id.type !== 'Identifier' && nameOf(n.init) === name;

/** Whether a pattern only takes parts that every error has. */
const isOfError = (p: B.Node): boolean =>
	p.type === 'ObjectPattern' &&
	p.properties.every(
		(m) => m.type === 'ObjectProperty' && !m.computed && PARTS.has(nameOf(m.key) ?? ''),
	);

const nameOf = (n: B.Node | null | undefined): string | null =>
	n?.type === 'Identifier' ? n.name : null;

const seenAs = (e: B.Expression, cls: string): B.TSAsExpression =>
	({
		type: 'TSAsExpression',
		expression: e,
		typeAnnotation: { type: 'TSTypeReference', typeName: id(cls) },
	}) as B.TSAsExpression;

/** Whether `n` gives `name` another meaning, or another value. */
const declares = (n: B.Node, name: string): boolean =>
	(isFunction(n) && (n.params as B.Node[]).some((p) => mentions(p, name))) ||
	(n.type === 'CatchClause' && mentions(n.param, name)) ||
	(n.type === 'VariableDeclarator' && mentions(n.id, name)) ||
	(n.type === 'AssignmentExpression' && nameOf(n.left) === name);

const mentions = (n: B.Node | null | undefined, name: string): boolean =>
	find(n, (i): i is B.Identifier => nameOf(i) === name).length > 0;

/** `v.code` in `inside` as `(v as cls).code`, where the part read is one `reads` accepts. */
function asClass(
	inside: readonly B.Node[],
	name: string,
	cls: string,
	reads: (part: string) => boolean = () => true,
): void {
	const root = { type: 'File', inside: [...inside] } as unknown as B.Node;
	rewrite(root, (n) => {
		if (declares(n, name)) return false;
		if (n.type !== 'MemberExpression' && n.type !== 'OptionalMemberExpression') return;
		if (n.computed || nameOf(n.object) !== name || !reads(nameOf(n.property) ?? '')) return;
		n.object = Object.assign(seenAs(n.object as B.Expression, cls), { loc: n.object.loc });
		return n;
	});
}

export function caught(project: Project, error: string): void {
	const classes = new Set(project.classes().map((c) => c.name));
	for (const { program } of project.files) {
		narrow(program, classes);
		rewrite(program, (n) => {
			if (n.type !== 'CatchClause' || !n.param) return;
			// (plainCatches() left only names.)
			const name = nameOf(n.param);
			if (!name) return;
			asClass(n.body.body, name, error, (part) => PARTS.has(part));
			// `catch ({ message })` is a variable of its own by now: `const { message } = e`.
			for (const d of find(n.body, isPatternOf(name)))
				if (isOfError(d.id)) d.init = seenAs(id(name), error);
			// An error that a function keeps: a variable of its own.
			if (!find(n.body, isFunction).some((f) => mentions(f, name))) {
				if (n.param.type === 'Identifier')
					delete (n.param as { typeAnnotation?: unknown }).typeAnnotation;
				return;
			}
			const raw = project.names.fresh(name);
			n.param = id(raw);
			n.body.body.unshift(variable('let', name, id(raw)));
		});
	}
}

/** Members of `v` where `v instanceof C` holds. */
function narrow(program: B.Program, classes: ReadonlySet<string>): void {
	type Fact = { name: string; cls: string };
	const facts = (test: B.Node, holds: boolean): Fact[] => {
		if (test.type === 'ParenthesizedExpression') return facts(test.expression, holds);
		if (test.type === 'UnaryExpression' && test.operator === '!')
			return facts(test.argument, !holds);
		if (test.type === 'LogicalExpression' && test.operator === (holds ? '&&' : '||'))
			return [...facts(test.left, holds), ...facts(test.right, holds)];
		if (!holds || test.type !== 'BinaryExpression' || test.operator !== 'instanceof') return [];
		const [name, cls] = [nameOf(test.left), nameOf(test.right)];
		return name && cls && classes.has(cls) ? [{ name, cls }] : [];
	};
	const apply = (test: B.Node, holds: boolean, inside: readonly B.Node[]): void => {
		for (const { name, cls } of facts(test, holds)) asClass(inside, name, cls);
	};
	const leaves = (s: B.Statement): boolean =>
		['ReturnStatement', 'ThrowStatement', 'ContinueStatement', 'BreakStatement'].includes(s.type) ||
		(s.type === 'BlockStatement' && s.body.length > 0 && leaves(s.body.at(-1) as B.Statement));
	rewrite(program, (n) => {
		if (n.type === 'IfStatement') {
			apply(n.test, true, [n.consequent]);
			if (n.alternate) apply(n.test, false, [n.alternate]);
		} else if (n.type === 'ConditionalExpression') {
			apply(n.test, true, [box(n, 'consequent')]);
			apply(n.test, false, [box(n, 'alternate')]);
		} else if (n.type === 'LogicalExpression' && n.operator !== '??')
			apply(n.left, n.operator === '&&', [box(n, 'right')]);
		else if (n.type === 'BlockStatement')
			n.body.forEach((s, i) => {
				if (s.type === 'IfStatement' && !s.alternate && leaves(s.consequent))
					apply(s.test, false, n.body.slice(i + 1));
			});
	});
}

/** A node whose child is that of `n`: what is asked of members does not replace the child itself. */
const box = (n: B.Node, key: string): B.Node =>
	({ type: 'File', child: (n as unknown as Record<string, B.Node>)[key] }) as unknown as B.Node;
