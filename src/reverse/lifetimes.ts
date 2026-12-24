// What the translator writes to count object references (`src/translate/lifetime.ts`) says nothing
// in VBA, where every reference is counted: the statements around and between a procedure's own go,
// and so does the list of a module's variables.
import type * as B from '@babel/types';
import type { ModuleContext } from './context';
import { isFunction, visitOwn } from './function-shape';

/** Statements that model where a VBA statement or block ends. */
const BOUNDARIES = new Set(['syncObjects', 'holdObjects', 'withSubject']);

/** The helper a statement calls, when it is one call of a helper. */
export function helperCall(s: B.Node | undefined, ctx: ModuleContext): string | undefined {
	return s?.type === 'ExpressionStatement' &&
		s.expression.type === 'CallExpression' &&
		s.expression.callee.type === 'Identifier'
		? ctx.helpers.get(s.expression.callee.name)
		: undefined;
}

/** `moduleObjects(() => [cache]);` and `useExactNumbers('bigint');`, which set the helpers up. */
export const setsUpHelpers = (s: B.Statement, ctx: ModuleContext): boolean =>
	['moduleObjects', 'useExactNumbers'].includes(helperCall(s, ctx) ?? '');

/** `catch (e) { throw failObjects(e); }`. */
function failsOnly(handler: B.CatchClause | null | undefined, ctx: ModuleContext): boolean {
	if (!handler) return true;
	const only = handler.body.body.length === 1 ? handler.body.body[0] : undefined;
	return (
		only?.type === 'ThrowStatement' &&
		only.argument.type === 'CallExpression' &&
		only.argument.callee.type === 'Identifier' &&
		ctx.helpers.get(only.argument.callee.name) === 'failObjects'
	);
}

const isNode = (value: unknown): value is B.Node =>
	typeof value === 'object' && value !== null && 'type' in value;

/** `tested(x)`, which only says where a header ends, is `x`. */
function dropTests(node: B.Node, ctx: ModuleContext): void {
	const plain = (value: unknown): unknown => {
		let e = value;
		while (
			isNode(e) &&
			e.type === 'CallExpression' &&
			e.callee.type === 'Identifier' &&
			e.arguments.length === 1 &&
			ctx.helpers.get(e.callee.name) === 'tested'
		)
			e = e.arguments[0];
		return e;
	};
	for (const [key, value] of Object.entries(node)) {
		if (Array.isArray(value)) value.forEach((item, i) => (value[i] = plain(item)));
		else if (isNode(value)) Reflect.set(node, key, plain(value));
	}
}

/** Takes the boundaries out of a block, its GoSub targets and its generated callbacks. */
function dropBoundaries(root: B.Node, ctx: ModuleContext): void {
	const functions: B.Node[] = [root];
	for (const fn of functions)
		visitOwn(fn, (node) => {
			const list =
				node.type === 'BlockStatement'
					? node.body
					: node.type === 'SwitchCase'
						? node.consequent
						: [];
			for (let i = list.length - 1; i >= 0; i--)
				if (BOUNDARIES.has(helperCall(list[i], ctx) ?? '')) list.splice(i, 1);
			dropTests(node, ctx);
			for (const child of Object.values(node).flat())
				if (isNode(child) && isFunction(child)) functions.push(child);
		});
}

/** The procedure's own statements, out of the generated `try` that counts its objects. */
export function unwrapLifetimes(body: B.Statement[], ctx: ModuleContext): B.Statement[] {
	const last = body.at(-1);
	if (last?.type !== 'TryStatement' || last.finalizer?.body.length !== 1) return body;
	const stmt = last.finalizer.body[0];
	const helper = helperCall(stmt, ctx);
	if (helper === 'finishObjects') {
		if (!failsOnly(last.handler, ctx) || helperCall(body.at(-2), ctx) !== 'beginObjects')
			return body;
		// Keep the code between the boundaries, including labels and the original With block.
		dropBoundaries(last.block, ctx);
		return [...body.slice(0, -2), ...last.block.body];
	}
	if (helper !== 'releaseLocals' || last.handler) return body;
	return unwrapReleased(body, last, stmt as B.ExpressionStatement);
}

/** Older translations release their confined locals once, in a `finally`. */
function unwrapReleased(
	body: B.Statement[],
	last: B.TryStatement,
	stmt: B.ExpressionStatement,
): B.Statement[] {
	const args = (stmt.expression as B.CallExpression).arguments;
	const prefix = body.slice(0, -1);
	const locals = new Set(
		prefix.flatMap((s) =>
			s.type === 'VariableDeclaration'
				? s.declarations.flatMap((v) => (v.id.type === 'Identifier' ? [v.id.name] : []))
				: [],
		),
	);
	if (!args.length || !args.every((arg) => arg.type === 'Identifier' && locals.has(arg.name)))
		return body;
	return [...prefix, ...last.block.body];
}
