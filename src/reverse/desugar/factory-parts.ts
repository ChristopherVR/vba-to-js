// The statements of a class factory (see class-factories.ts), each in the one form that the passes
// after it read: the older ways to say a base, to copy members and to give a class a default one.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { isMember, memberName, nameOf, ofPrototype } from './constructor-bodies';
import { isLiteral } from './factory-arguments';
import {
	block,
	call,
	copyOf,
	find,
	id,
	isFunction,
	keyName,
	member,
	rewrite,
	run,
} from './rewrite';

/** The assignment that a statement is, `a = b;`. */
export function assignmentOf(s: B.Node | undefined): B.AssignmentExpression | null {
	const e = s?.type === 'ExpressionStatement' ? plain(s.expression) : null;
	return e?.type === 'AssignmentExpression' && e.operator === '=' ? e : null;
}

/** `var child; ... child = function () {};` at one place: `var child = function () {};`. */
export function joined(body: B.Statement[]): B.Statement[] {
	const open = new Map<string, B.VariableDeclarator>();
	for (const s of body)
		if (s.type === 'VariableDeclaration')
			for (const v of s.declarations) {
				const name = nameOf(v.id);
				if (name && !v.init) open.set(name, v);
			}
	const started = new Set<B.VariableDeclarator>();
	const made = body.map((s) => {
		const a = assignmentOf(s);
		const v = open.get(nameOf(a?.left) ?? '');
		if (!a || !v || started.has(v)) return s;
		started.add(v);
		return {
			...{ type: 'VariableDeclaration', kind: 'var', loc: s.loc },
			declarations: [{ ...v, init: a.right }],
		} as B.VariableDeclaration;
	});
	return made.flatMap((s): B.Statement[] => {
		if (s.type !== 'VariableDeclaration') return [s];
		const left = s.declarations.filter((v) => !started.has(v));
		return left.length ? [Object.assign(s, { declarations: left })] : [];
	});
}

/**
 * `var F = function () {}; F.prototype = Base.prototype; Child.prototype = new F();`, as a base was
 * given before `Object.create`.
 */
export function throughEmpty(body: B.Statement[]): B.Statement[] {
	const bases = new Map<string, string>();
	for (const s of body) {
		const a = assignmentOf(s);
		const [of, base] = [ofPrototype(a?.left), ofPrototype(a && plain(a.right))];
		if (of && base) bases.set(of, base);
	}
	if (!bases.size) return body;
	const used = new Set<string>();
	const made = body.map((s) => {
		const a = assignmentOf(s);
		const right = a && plain(a.right);
		const base =
			right?.type === 'NewExpression' ? bases.get(nameOf(right.callee) ?? '') : undefined;
		if (!a || !base || !ofPrototype(a.left)) return s;
		used.add(nameOf((right as B.NewExpression).callee) as string);
		const create = call(member(id('Object'), 'create'), [member(id(base), 'prototype')]);
		return { ...s, expression: { ...a, right: create } } as B.Statement;
	});
	return made.flatMap((s): B.Statement[] => {
		const of = ofPrototype(assignmentOf(s)?.left);
		if (of && used.has(of)) return [];
		if (s.type === 'FunctionDeclaration' && used.has(s.id?.name ?? '')) return [];
		if (s.type !== 'VariableDeclaration') return [s];
		const left = s.declarations.filter((v) => !used.has(nameOf(v.id) ?? ''));
		return left.length ? [{ ...s, declarations: left }] : [];
	});
}

/** The name, the object and the body of `for (k in P) { ... }` and `Object.keys(P).forEach(...)`. */
function keyLoop(s: B.Statement): { key: string | null; of: B.Node; body: B.Node } | null {
	if (s.type === 'ForInStatement') {
		const { left } = s;
		const key = left.type === 'VariableDeclaration' ? left.declarations[0]?.id : left;
		return { key: nameOf(key), of: s.right, body: s.body };
	}
	const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
	if (e?.type !== 'CallExpression' || !isMember(e.callee) || memberName(e.callee) !== 'forEach')
		return null;
	const [f, more] = e.arguments;
	const keys = plain(e.callee.object);
	if (!f || more || !isFunction(f) || f.params.length !== 1) return null;
	if (keys.type !== 'CallExpression' || !isMember(keys.callee)) return null;
	const isKeys = nameOf(keys.callee.object) === 'Object' && memberName(keys.callee) === 'keys';
	const [of] = keys.arguments;
	const body = isBody(f.body) ? f.body : run(f.body);
	return isKeys && of ? { key: nameOf(f.params[0]), of, body } : null;
}

const isBody = (n: B.Node): n is B.BlockStatement => n.type === 'BlockStatement';

/** `for (k in P) if (P.hasOwnProperty(k)) C[k] = P[k];`, as the call that copies as much. */
export function copies(s: B.Statement): B.Statement {
	const loop = keyLoop(s);
	if (!loop) return s;
	const { key, of } = loop;
	let body: B.Node | undefined | null = loop.body;
	for (;;) {
		if (body?.type === 'BlockStatement' && body.body.length === 1) body = body.body[0];
		else if (body?.type === 'IfStatement' && !body.alternate && isOwnTest(body.test))
			body = body.consequent;
		else break;
	}
	const a = assignmentOf(body ?? undefined);
	const from = a && plain(a.right);
	if (!key || !a || !isMember(a.left) || !isMember(from)) return s;
	const isEach = [a.left, from].every((m) => m.computed && nameOf(m.property) === key);
	if (!isEach || nameOf(from.object) === null || nameOf(from.object) !== nameOf(of)) return s;
	const to = a.left.object as B.Expression;
	return Object.assign(run(call(member(id('Object'), 'assign'), [to, of as B.Expression])), {
		loc: s.loc ?? null,
	});
}

/** `P.hasOwnProperty(k)`, and `k !== 'constructor'`, which a class has anyway. */
const isOwnTest = (n: B.Node): boolean =>
	n.type === 'BinaryExpression'
		? /^!==?$/.test(n.operator) &&
			[n.left, n.right].some((x) => x.type === 'StringLiteral' && x.value === 'constructor')
		: n.type === 'CallExpression' &&
			find(n, (x): x is B.Identifier => /^(?:hasOwnProperty|hasOwn|has)$/.test(nameOf(x) ?? ''))
				.length > 0;

/** `if (!C.prototype.init) C.prototype.init = function () {};`, where it is known what the class has. */
export function defaults(body: readonly B.Statement[], name: string): B.Statement[] {
	const has = new Set<string>();
	let hasBase = false;
	return body.flatMap((s): B.Statement[] => {
		const { type } = s;
		const test = type === 'IfStatement' && !s.alternate ? plain(s.test) : null;
		const of =
			test?.type === 'UnaryExpression' && test.operator === '!' ? plain(test.argument) : null;
		if (type === 'IfStatement' && isMember(of) && ofPrototype(of.object) === name) {
			const key = memberName(of) ?? '';
			if (has.has(key)) return [];
			if (hasBase) return [s];
			return s.consequent.type === 'BlockStatement' ? s.consequent.body : [s.consequent];
		}
		const a = assignmentOf(s);
		if (ofPrototype(a?.left) === name) hasBase = true;
		if (a && isMember(a.left) && ofPrototype(a.left.object) === name)
			has.add(memberName(a.left) ?? '');
		const e = type === 'ExpressionStatement' ? plain(s.expression) : null;
		const [to, ...from] = e?.type === 'CallExpression' ? e.arguments : [];
		if (ofPrototype(to) === name)
			for (const o of from)
				if (isLiteral(o)) for (const p of o.properties) has.add(keyName(p) ?? '');
		return [s];
	});
}

/** The items of `[a].concat([b])`, and of an array that is written out. */
function itemsOf(e: B.Node): B.Expression[] | null {
	const at = plain(e);
	if (at.type === 'ArrayExpression')
		return at.elements.every((x) => x && x.type !== 'SpreadElement')
			? (at.elements as B.Expression[])
			: null;
	if (at.type !== 'CallExpression' || !isMember(at.callee) || memberName(at.callee) !== 'concat')
		return null;
	const parts = [at.callee.object, ...at.arguments].map(itemsOf);
	return parts.every((p) => p !== null) ? (parts as B.Expression[][]).flat() : null;
}

/** `[A, B].forEach(function (m) { copy(m); });`, once for each item. */
export function unrolled(s: B.Statement): B.Statement[] {
	const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
	if (e?.type !== 'CallExpression' || !isMember(e.callee) || memberName(e.callee) !== 'forEach')
		return [s];
	const [f, more] = e.arguments;
	const items = itemsOf(e.callee.object);
	if (!items || !f || more || !isFunction(f) || f.params.length !== 1) return [s];
	const name = nameOf(f.params[0]);
	if (!name) return [s];
	return items.flatMap((item) => {
		const made = isBody(f.body) ? copyOf(f.body) : block([run(copyOf(f.body))]);
		made.body = made.body.map(copies);
		const uses = find(made, (n): n is B.Identifier => nameOf(n) === name);
		if (uses.length !== 1 && item.type !== 'Identifier') return [s];
		rewrite(made, (n, parent, key) =>
			nameOf(n) === name && !(isMember(parent) && key === 'property') ? copyOf(item) : undefined,
		);
		return made.body;
	});
}
