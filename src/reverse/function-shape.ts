// Questions about a TypeScript function the procedure writers ask: its statements (an arrow
// with an expression body is one `return`), whether it gives back a value (a VBA `Function`) or
// not (a `Sub`), and whether a function nested in a procedure is the translator's GoSub target
// (no parameters, called as a statement and nothing else) rather than a closure.
import type * as B from '@babel/types';
import { mentions } from './walk';

/** A function the reverse translator writes as a VBA procedure. */
export type FunctionLike =
	| B.FunctionDeclaration
	| B.ClassMethod
	| B.ArrowFunctionExpression
	| B.FunctionExpression
	| B.ObjectMethod;

const BUDGET = 1_000_000;

/** Procedures of the support module that give nothing back (desugar/support-call.ts). */
const SUPPORT_SUBS =
	/^ support (?:PromiseResolve|PromiseReject|QueueJob|TimerStop|JobsStart|JobsRun)$/;

/** A statically bound named call runs its argument callbacks synchronously in
 * the calling procedure. Restore the written order without introducing closures. */
export function boundArguments(
	e: B.CallExpression,
	named: (id: B.Identifier) => boolean,
): B.CallExpression['arguments'] | null {
	const [names, ...args] = e.arguments;
	if (names?.type !== 'ArrayExpression' || names.elements.some((n) => n?.type !== 'StringLiteral'))
		return null;
	const out: B.CallExpression['arguments'] = [];
	for (const arg of args) {
		if (arg.type === 'Identifier' && arg.name === 'undefined') {
			out.push(arg);
			continue;
		}
		const name =
			arg.type === 'CallExpression' &&
			arg.callee.type === 'Identifier' &&
			named(arg.callee) &&
			arg.arguments.length === 2 &&
			arg.arguments[0]?.type === 'StringLiteral'
				? arg
				: null;
		const read = name ? name.arguments[1] : arg;
		if (
			read?.type !== 'ArrowFunctionExpression' ||
			read.async ||
			read.params.length ||
			read.body.type === 'BlockStatement'
		)
			return null;
		out.push(name ? { ...name, arguments: [name.arguments[0]!, read.body] } : read.body);
	}
	return out;
}

/** `vbStoreProperty([G()], (next) => ReDim(rows[F()].Items, ...next))`: the bounds put back. */
function spreadBounds(
	store: B.ArrowFunctionExpression,
	bounds: B.Node,
): B.CallExpression | B.AssignmentExpression | null {
	const { body } = store;
	const resize = body.type === 'AssignmentExpression' ? body.right : body;
	if (bounds.type !== 'ArrayExpression' || resize.type !== 'CallExpression') return null;
	const last = resize.arguments.at(-1);
	if (last?.type !== 'SpreadElement' || last.argument.type !== 'Identifier') return null;
	if (last.argument.name !== (store.params[0] as B.Identifier).name) return null;
	const items = bounds.elements as B.CallExpression['arguments'];
	const out = { ...resize, arguments: [...resize.arguments.slice(0, -1), ...items] };
	return body.type === 'AssignmentExpression' ? { ...body, right: out } : out;
}

/** The right side of a generated indexed property store is evaluated outside its setter. */
export function propertyStore(
	e: B.CallExpression,
): B.CallExpression | B.AssignmentExpression | null {
	const [store, value, object] = [...e.arguments].reverse();
	if (
		!value ||
		value.type === 'SpreadElement' ||
		value.type === 'ArgumentPlaceholder' ||
		store?.type !== 'ArrowFunctionExpression' ||
		store.async ||
		store.params.length !== e.arguments.length - 1 ||
		!store.params.every((p) => p.type === 'Identifier')
	)
		return null;
	const spread = object ? null : spreadBounds(store, value);
	if (spread) return spread;
	if (store.body.type === 'AssignmentExpression') {
		// `rows[Next()].Total = nextValue`: the place of an array element or of a field of one.
		const { left, right, operator } = store.body;
		const { name } = store.params[0] as B.Identifier;
		if (operator !== '=' || object || mentions([left], new Set([name]))) return null;
		if (right.type === 'Identifier')
			return right.name === name ? { ...store.body, right: value } : null;
		// `list[Next()] = asVariant(nextValue)`: the default member is read after the subscripts.
		const [read] = right.type === 'CallExpression' ? right.arguments : [];
		return right.type === 'CallExpression' &&
			right.callee.type === 'Identifier' &&
			/^(?:vba\d*_)?asVariant$/.test(right.callee.name) &&
			read?.type === 'Identifier' &&
			read.name === name
			? { ...store.body, right: { ...right, arguments: [value] } }
			: null;
	}
	if (store.body.type !== 'CallExpression') return null;
	const setter = store.body;
	const last = setter.arguments.at(-1);
	const indices = setter.arguments.slice(0, -1);
	if (
		last?.type !== 'Identifier' ||
		last.name !== (store.params.at(-1) as B.Identifier).name ||
		!indices.length
	)
		return null;
	// `let_Total(i, nextValue)`: the property of a standard module.
	if (setter.callee.type === 'Identifier')
		return object || mentions(indices, new Set([last.name]))
			? null
			: { ...setter, arguments: [...indices, value] };
	if (
		setter.callee.type !== 'MemberExpression' ||
		setter.callee.computed ||
		setter.callee.property.type !== 'Identifier' ||
		!/^(let|set)_/.test(setter.callee.property.name) ||
		mentions([setter.callee.object, ...indices], new Set([last.name]))
	)
		return null;
	if (!object) return { ...setter, arguments: [...indices, value] };
	const [on] = store.params as B.Identifier[];
	const { callee } = setter;
	// `vbReceiver(object).set_Item(...)`: the object is found to be Nothing after the arguments.
	const receiver = callee.object;
	const checked =
		receiver.type === 'CallExpression' &&
		receiver.callee.type === 'Identifier' &&
		/^(?:vba\d*_)?vbReceiver$/.test(receiver.callee.name)
			? receiver.arguments[0]
			: receiver;
	if (checked?.type !== 'Identifier' || checked.name !== on?.name) return null;
	return {
		...setter,
		callee: { ...callee, object: object as B.Expression },
		arguments: [...indices, value],
	};
}

/** A generated variantCall invokes its argument immediately within the caller's scope. */
export function variantInvocation(e: B.CallExpression): B.CallExpression | null {
	const invoke = e.arguments[0];
	return e.arguments.length === 1 &&
		invoke?.type === 'ArrowFunctionExpression' &&
		!invoke.async &&
		invoke.params.length === 0 &&
		invoke.body.type === 'CallExpression'
		? invoke.body
		: null;
}

export const isFunction = (n: { type: string }): boolean =>
	n.type === 'FunctionDeclaration' ||
	n.type === 'FunctionExpression' ||
	n.type === 'ArrowFunctionExpression' ||
	n.type === 'ClassMethod' ||
	n.type === 'ObjectMethod' ||
	n.type === 'ClassDeclaration' ||
	n.type === 'ClassExpression';

/** Visits the nodes of a function's own body (not nested functions or classes). */
export function visitOwn(root: unknown, visit: (n: B.Node) => boolean | void): void {
	const stack: unknown[] = [root];
	let budget = BUDGET;
	while (stack.length > 0 && budget-- > 0) {
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			for (let i = n.length - 1; i >= 0; i--) stack.push(n[i]);
			continue;
		}
		const o = n as B.Node;
		if (typeof (o as { type?: unknown }).type !== 'string') continue;
		if (o !== root && isFunction(o)) continue;
		if (visit(o) === false) continue;
		for (const [k, v] of Object.entries(o)) {
			if (k === 'loc' || k.endsWith('Comments') || k === 'extra') continue;
			if (k === 'typeAnnotation' || k === 'returnType' || k === 'typeParameters') continue;
			if (v && typeof v === 'object') stack.push(v);
		}
	}
}

/** Whether a function is declared to give something back. */
function saysResult(fn: FunctionLike): boolean {
	const type = fn.returnType?.type === 'TSTypeAnnotation' ? fn.returnType.typeAnnotation : null;
	return !!type && !/^TS(?:Void|Undefined|Never)Keyword$/.test(type.type);
}

/** The statements of a function's body (an expression body is `return expression`). */
export function bodyOf(fn: FunctionLike): B.Statement[] {
	if (fn.body.type === 'BlockStatement') return fn.body.body;
	if (isStatementLike(fn.body) && fn.body.type === 'CallExpression' && !saysResult(fn))
		return [
			{
				type: 'ExpressionStatement',
				expression: fn.body,
				loc: fn.body.loc,
			} as B.ExpressionStatement,
		];
	const ret: B.ReturnStatement = {
		type: 'ReturnStatement',
		argument: fn.body,
		loc: fn.body.loc ?? null,
		start: fn.body.start ?? null,
		end: fn.body.end ?? null,
	} as B.ReturnStatement;
	return [ret];
}

/** Whether a function gives back a value somewhere (a `return` with an argument). */
export function returnsValue(fn: FunctionLike): boolean {
	if (fn.body.type !== 'BlockStatement') return !isStatementLike(fn.body);
	let found = false;
	visitOwn(fn.body, (n) => {
		if (n.type === 'ReturnStatement' && n.argument) found = true;
		return !found;
	});
	return found;
}

/**
 * An arrow expression whose value is deliberately discarded or is normally unused.
 */
export function isStatementLike(e: B.Expression): boolean {
	if (e.type === 'UnaryExpression' && e.operator === 'void') return true;
	if (e.type !== 'CallExpression') return false;
	const c = e.callee;
	if (c.type === 'Identifier' && SUPPORT_SUBS.test(c.name)) return true;
	if (
		c.type === 'MemberExpression' &&
		c.object.type === 'Identifier' &&
		c.object.name === 'console'
	)
		return true;
	if (c.type === 'MemberExpression' && c.property.type === 'Identifier') {
		const name = c.property.name;
		if (c.object.type === 'Identifier' && c.object.name === 'Debug') return true;
		return ['push', 'forEach', 'set', 'add', 'delete', 'clear', 'unshift', 'Print'].includes(name);
	}
	return false;
}

/** Whether a function body refers to `this` (outside nested non-arrow functions). */
export function usesThis(fn: FunctionLike): boolean {
	let found = false;
	const stack: unknown[] = [fn.body];
	let budget = BUDGET;
	while (stack.length > 0 && budget-- > 0 && !found) {
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			stack.push(...n);
			continue;
		}
		const o = n as B.Node;
		if (typeof (o as { type?: unknown }).type !== 'string') continue;
		if (o.type === 'ThisExpression') found = true;
		if (o.type === 'FunctionExpression' || o.type === 'FunctionDeclaration') continue;
		if (o.type === 'ClassDeclaration' || o.type === 'ClassExpression') continue;
		for (const [k, v] of Object.entries(o))
			if (k !== 'loc' && v && typeof v === 'object') stack.push(v);
	}
	return found;
}

/**
 * Whether a nested function is a GoSub target: no parameters, no `return` of a value, and every
 * mention of its name in the procedure is a call statement `name()`.
 */
export function isGoSubTarget(f: B.FunctionDeclaration, body: readonly B.Statement[]): boolean {
	if (!f.id || f.params.length > 0 || f.async || f.generator || returnsValue(f)) return false;
	const name = f.id.name;
	let ok = true;
	const calls = new Set<B.Node>();
	visitAll(body, (n) => {
		if (
			n.type === 'ExpressionStatement' &&
			n.expression.type === 'CallExpression' &&
			n.expression.callee.type === 'Identifier' &&
			n.expression.callee.name === name &&
			n.expression.arguments.length === 0
		)
			calls.add(n.expression.callee);
	});
	visitAll(body, (n) => {
		if (n.type === 'Identifier' && n.name === name && !calls.has(n) && n !== f.id) ok = false;
	});
	// A GoSub target shares the procedure's variables but not a nested function's.
	return ok;
}

export function visitAll(root: unknown, visit: (n: B.Node) => void): void {
	const stack: unknown[] = [root];
	let budget = BUDGET;
	while (stack.length > 0 && budget-- > 0) {
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			stack.push(...n);
			continue;
		}
		const o = n as B.Node;
		if (typeof (o as { type?: unknown }).type !== 'string') continue;
		visit(o);
		for (const [k, v] of Object.entries(o))
			if (k !== 'loc' && v && typeof v === 'object') stack.push(v);
	}
}

/** A function declared at the top of a module, by name. */
export function declaredFunction(
	body: readonly B.Statement[],
	name: string,
): B.FunctionDeclaration | null {
	for (const s of body) {
		const d = s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;
		if (d.type === 'FunctionDeclaration' && d.id?.name === name) return d;
	}
	return null;
}

/** The constructor of a class of the program, if it takes parameters. */
export function parameterisedConstructor(d: B.ClassDeclaration): B.ClassMethod | null {
	for (const m of d.body.body)
		if (m.type === 'ClassMethod' && m.kind === 'constructor' && m.params.length > 0) return m;
	return null;
}
