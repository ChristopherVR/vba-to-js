// The bodies of the classes that stood as constructor functions: what they say of their base, and
// the ways in which a constructor asks whether it was called without `new`.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { callable } from './calls-without-new';
import { find, id, isFunction, keyName, rewrite } from './rewrite';

type Member = B.MemberExpression;

export const isMember = (n: B.Node | null | undefined): n is Member =>
	n?.type === 'MemberExpression';

export const nameOf = (n: B.Node | null | undefined): string | null =>
	n?.type === 'Identifier' ? n.name : null;

export const memberName = (e: Member): string | null =>
	keyName({ key: e.property, computed: e.computed } as unknown as B.Node);

/** `Box` of `Box.prototype`. */
export const ofPrototype = (e: B.Node | null | undefined): string | null =>
	isMember(e) && memberName(e) === 'prototype' ? nameOf(e.object) : null;

/** Whether a function uses its own `this`. */
export const usesThis = (body: B.Node): boolean =>
	find(
		body,
		(n) => n.type === 'ThisExpression',
		(n) => !isFunction(n) || n.type === 'ArrowFunctionExpression',
	).length > 0;

/** Writes what a constructor says of its base as `super(...)`, and functions it keeps as arrows. */
export function constructorOf(
	cls: B.ClassDeclaration,
	classes: ReadonlyMap<string, B.ClassDeclaration>,
): void {
	const base = nameOf(cls.superClass);
	const [made] = cls.body.body as [B.ClassMethod];
	const own = (cls.id as B.Identifier).name;
	let isCalled = false;
	// `if (!(this instanceof Box)) return new Box();`: a class is never called without `new`.
	const self = selfOf(made.body.body);
	const body = made.body.body.filter(
		(s) => !(s.type === 'IfStatement' && asksForNew(s, own, self)),
	);
	if (body.length < made.body.body.length) callable.add(cls);
	made.body.body = body;
	rewrite(made.body, (n) => {
		if (n.type === 'FunctionExpression' && !n.generator && !n.id && usesThis(n.body))
			return { ...n, type: 'ArrowFunctionExpression', expression: false } as unknown as B.Node;
		if (isFunction(n) && n.type !== 'ArrowFunctionExpression') return false;
		if (!base || n.type !== 'CallExpression' || !isMember(n.callee)) return undefined;
		if (nameOf(n.callee.object) !== base) return undefined;
		const how = memberName(n.callee);
		const [self, ...given] = n.arguments;
		if (self?.type !== 'ThisExpression' || (how !== 'call' && how !== 'apply')) return undefined;
		isCalled = true;
		const args =
			how === 'call'
				? given
				: (nameOf(given[0]) === 'arguments' && passedOn(made, 'constructor', base, classes)) ||
					given.map((a) => ({ type: 'SpreadElement', argument: a }) as B.SpreadElement);
		return { ...n, callee: { type: 'Super' }, arguments: args } as B.CallExpression;
	});
	// `return Base.apply(this, arguments);`
	const last = made.body.body.at(-1);
	if (last?.type === 'ReturnStatement' && last.argument?.type === 'CallExpression')
		if (last.argument.callee.type === 'Super')
			made.body.body.splice(-1, 1, {
				type: 'ExpressionStatement',
				expression: last.argument,
				loc: last.loc,
			} as B.ExpressionStatement);
	if (base && !isCalled)
		made.body.body.unshift({
			type: 'ExpressionStatement',
			expression: { type: 'CallExpression', callee: { type: 'Super' }, arguments: [] },
		} as unknown as B.ExpressionStatement);
}

/** `self` after `var self = this;` at the start. */
function selfOf(body: readonly B.Statement[]): string | null {
	const s = body.find((x) => x.type !== 'ExpressionStatement');
	const made = s?.type === 'VariableDeclaration' ? s.declarations : [];
	return nameOf(made.find((v) => v.init?.type === 'ThisExpression')?.id);
}

/** `Shape.prototype.area.call(this)` in a method of a class above it, as `super.area()`. */
export function callsOfBase(
	cls: B.ClassDeclaration,
	classes: ReadonlyMap<string, B.ClassDeclaration>,
): void {
	const base = nameOf(cls.superClass);
	if (!base) return;
	for (const m of cls.body.body) {
		if (m.type !== 'ClassMethod' || m.static) continue;
		rewrite(m.body, (n) => {
			if (isFunction(n) && n.type !== 'ArrowFunctionExpression') return false;
			if (n.type !== 'CallExpression' || !isMember(n.callee)) return undefined;
			const [f, how] = [n.callee.object, memberName(n.callee)];
			const [on, ...given] = n.arguments;
			if (!isMember(f) || ofPrototype(f.object) !== base) return undefined;
			if (on?.type !== 'ThisExpression' || (how !== 'call' && how !== 'apply')) return undefined;
			const args =
				how === 'call'
					? given
					: (nameOf(given[0]) === 'arguments' && passedOn(m, memberName(f), base, classes)) ||
						given.map((a) => ({ type: 'SpreadElement', argument: a }) as B.SpreadElement);
			const callee = { ...f, object: { type: 'Super' } };
			return { ...n, callee, arguments: args } as unknown as B.CallExpression;
		});
	}
}

/**
 * `A.prototype.go.apply(this, arguments)` hands on what the method itself takes, which gets the
 * parameters of the other one where it names fewer.
 */
function passedOn(
	m: B.ClassMethod,
	name: string | null,
	base: string,
	classes: ReadonlyMap<string, B.ClassDeclaration>,
): B.Identifier[] | null {
	const of = (cls: B.ClassDeclaration | undefined): B.ClassMethod | undefined =>
		cls &&
		(cls.body.body.find(
			(x): x is B.ClassMethod => x.type === 'ClassMethod' && !x.static && keyName(x) === name,
		) ??
			of(classes.get(nameOf(cls.superClass) ?? '')));
	const above = of(classes.get(base));
	const isPlain = [...m.params, ...(above?.params ?? [])].every((p) => p.type === 'Identifier');
	// (What it takes is not all in its parameters when it asks for `arguments`.)
	const asks = (n: B.Node): n is B.Node => nameOf(n) === 'arguments';
	if (!above || !isPlain || find(above.body, asks).length) return null;
	const own = m.params as B.Identifier[];
	const more = (above.params as B.Identifier[]).slice(own.length);
	const isTaken = (p: B.Identifier): boolean =>
		own.some((o) => o.name === p.name) ||
		find(m.body, (n): n is B.Identifier => n.type === 'Identifier' && n.name === p.name).length > 0;
	if (more.some(isTaken)) return null;
	m.params = [...own, ...more.map((p) => id(p.name))];
	return m.params.map((p) => id((p as B.Identifier).name));
}

function asksForNew({ test, alternate }: B.IfStatement, own: string, self: string | null): boolean {
	if (alternate || test.type !== 'UnaryExpression' || test.operator !== '!') return false;
	const of = plain(test.argument);
	// `if (!new.target)`
	if (of.type === 'MetaProperty') return true;
	return (
		of.type === 'BinaryExpression' &&
		of.operator === 'instanceof' &&
		(of.left.type === 'ThisExpression' || (self !== null && nameOf(of.left) === self)) &&
		nameOf(of.right) === own
	);
}
