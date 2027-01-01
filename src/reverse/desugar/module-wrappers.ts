// A whole file inside one function, as libraries were written for browsers and Node alike:
// `(function () { ... module.exports = Queue; })();`, `(function (lib) { ... })(exports);` and the
// form that asks where it runs, `(function (root, factory) { ... })(this, function () { ... });`.
// In VBA a file is a module already, so what the function holds stands in the file itself.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { HandFile } from './files';
import { find, id, isFunction, rewrite, run, store, variable } from './rewrite';

type Written = B.FunctionExpression | B.ArrowFunctionExpression;

const isWritten = (n: B.Node | null | undefined): n is Written =>
	(n?.type === 'FunctionExpression' || n?.type === 'ArrowFunctionExpression') &&
	!n.async &&
	!n.generator;

const isNamed = (n: B.Node | null | undefined, name: string): boolean =>
	n?.type === 'Identifier' && n.name === name;

/** `exports` and `module.exports`. */
const isExports = (n: B.Node): boolean =>
	isNamed(n, 'exports') ||
	(n.type === 'MemberExpression' && isNamed(n.object, 'module') && isNamed(n.property, 'exports'));

/** The function that a file calls where it stands, with what it gives it. */
function called(program: B.Program): { f: Written; args: B.Node[] } | null {
	const [only, more] = program.body.filter((s) => s.type !== 'EmptyStatement');
	if (only?.type !== 'ExpressionStatement' || more) return null;
	let e = plain(only.expression);
	// `!function () { ... }();`
	if (e.type === 'UnaryExpression') e = plain(e.argument);
	if (e.type !== 'CallExpression') return null;
	const callee = plain(e.callee);
	if (isWritten(callee)) return { f: callee, args: e.arguments };
	// `(function () { ... }).call(this);`
	if (callee.type !== 'MemberExpression' || !isNamed(callee.property, 'call')) return null;
	const f = plain(callee.object);
	return isWritten(f) ? { f, args: e.arguments.slice(1) } : null;
}

/** `typeof exports === 'undefined' ? (this.lib = {}) : exports` in Node. */
function ofNode(e: B.Node): B.Node {
	if (e.type !== 'ConditionalExpression') return e;
	return [e.consequent, e.alternate].map(plain).find(isExports) ?? e;
}

/** The statements of a function, with its parameters as the names of what it is given. */
function opened(f: Written, args: readonly B.Node[]): B.Statement[] | null {
	if (f.body.type !== 'BlockStatement') return null;
	const made: B.Statement[] = [];
	for (const [i, p] of f.params.entries()) {
		const given = args[i];
		if (p.type !== 'Identifier') return null;
		const uses = find(f.body, (n): n is B.Identifier => isNamed(n, p.name));
		if (!uses.length) continue;
		if (!given) return null;
		const value = ofNode(plain(given));
		if (isExports(value)) {
			if (p.name !== 'exports')
				rewrite(f.body, (n, parent, key) =>
					isNamed(n, p.name) && !isKey(parent, key) ? id('exports') : undefined,
				);
		} else if (value.type === 'CallExpression' && isNamed(value.callee, 'require'))
			made.push(variable('const', p.name, value));
		else return null;
	}
	const { body } = f.body;
	const last = body.at(-1);
	const gives = last?.type === 'ReturnStatement' && !!last.argument;
	const inner = gives ? body.slice(0, -1) : body;
	// (A file has no `return`.)
	const returns = find(
		{ type: 'File', body: inner } as unknown as B.Node,
		isReturn,
		(n) => !isFunction(n),
	);
	return returns.length ? null : [...made, ...body];
}

const isReturn = (n: B.Node): n is B.ReturnStatement => n.type === 'ReturnStatement';

const isKey = (parent: B.Node | null | undefined, key: string): boolean =>
	(key === 'property' && parent?.type === 'MemberExpression' && !parent.computed) ||
	(key === 'key' && parent?.type === 'ObjectProperty' && !parent.computed);

/** What a file gives, for the `return` at the end of its function. */
const given = (e: B.Expression, loc: B.Node['loc']): B.Statement => {
	const whole = {
		...{ type: 'MemberExpression', object: id('module'), property: id('exports') },
		computed: false,
	} as B.MemberExpression;
	return Object.assign(run(store(whole, e)), { loc: loc ?? null });
};

export function moduleWrappers(files: readonly HandFile[]): void {
	for (const { program } of files) {
		const at = called(program);
		if (!at) continue;
		const { f, args } = at;
		const body = factoryOf(f, args) ?? opened(f, args);
		if (!body) continue;
		const last = body.at(-1);
		program.body =
			last?.type === 'ReturnStatement'
				? [...body.slice(0, -1), ...(last.argument ? [given(last.argument, last.loc)] : [])]
				: body;
	}
}

/** `(function (root, factory) { ... module.exports = factory(require('a')); ... })(this, f)`: what `f` says. */
function factoryOf(f: Written, args: readonly B.Node[]): B.Statement[] | null {
	const at = args.findIndex((a) => isWritten(plain(a)));
	const name = f.params[at];
	if (at < 0 || name?.type !== 'Identifier') return null;
	const made = plain(args[at] as B.Node);
	const calls = find(f.body, (n): n is B.CallExpression => n.type === 'CallExpression').filter(
		(c) => isNamed(c.callee, name.name),
	);
	const assigned = find(
		f.body,
		(n): n is B.AssignmentExpression => n.type === 'AssignmentExpression' && isExports(n.left),
	).map((n) => plain(n.right));
	// The call for Node: what `module.exports` gets, or the one that is handed `exports`.
	const call =
		calls.find((c) => assigned.includes(c)) ??
		calls.find((c) => c.arguments.some((a) => isExports(a)));
	return call && isWritten(made) ? opened(made, call.arguments) : null;
}
