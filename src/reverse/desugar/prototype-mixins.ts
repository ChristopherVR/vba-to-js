// `Object.assign(Box.prototype, sized)`, where `sized` is an object literal of the file, gives the
// class copies of the methods: the literal stands in the call, where constructor-functions.ts and
// `classMixins` read it. `for (var k in sized) Box.prototype[k] = sized[k]` says the same, and so does
// `Object.assign(Box.prototype, Events.prototype)` for what the file gave that prototype by then.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { declared, type HandFile } from './files';
import { usesThis } from './constructor-bodies';
import {
	block,
	call,
	copyOf,
	find,
	giveBack,
	id,
	isFunction,
	keyName,
	member,
	rewrite,
} from './rewrite';

const isLiteral = (n: B.Node | null | undefined): n is B.ObjectExpression =>
	n?.type === 'ObjectExpression';

const nameOf = (n: B.Node | null | undefined): string => (n?.type === 'Identifier' ? n.name : '');

const ofPrototype = (e: B.Node | undefined): string =>
	e?.type === 'MemberExpression' && !e.computed && nameOf(e.property) === 'prototype'
		? nameOf(e.object)
		: '';

/** `Object.assign(Box.prototype, a, b)`. */
function assigned(s: B.Node): B.CallExpression | null {
	const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
	if (e?.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return null;
	const { object, property } = e.callee;
	const isIt = nameOf(object) === 'Object' && nameOf(property) === 'assign';
	return isIt && ofPrototype(e.arguments[0]) ? e : null;
}

/** The loop that copies each member, as the call that does. */
function copied(s: B.Statement): B.Statement {
	if (s.type !== 'ForInStatement' || s.left.type !== 'VariableDeclaration') return s;
	const key = nameOf(s.left.declarations[0]?.id);
	let body: B.Statement | undefined = s.body;
	while (body?.type === 'BlockStatement' && body.body.length === 1) body = body.body[0];
	const e = body?.type === 'ExpressionStatement' ? plain(body.expression) : null;
	if (e?.type !== 'AssignmentExpression' || e.operator !== '=' || !key) return s;
	const [to, from] = [e.left, plain(e.right)];
	if (to.type !== 'MemberExpression' || from.type !== 'MemberExpression') return s;
	const isEach = [to, from].every((m) => m.computed && nameOf(m.property) === key);
	const isSame =
		nameOf(from.object) === nameOf(s.right) && ofPrototype(from.object) === ofPrototype(s.right);
	if (!isEach || !ofPrototype(to.object) || !isSame) return s;
	const made = call(member(id('Object'), 'assign'), [to.object, s.right]);
	return { type: 'ExpressionStatement', expression: made, loc: s.loc } as B.ExpressionStatement;
}

/** What declares constructors: a file, or the function around a module of its own. */
export type Body = B.Program | B.BlockStatement;

/** A file, and each block in it that puts something on a prototype. */
export function bodiesOf(program: B.Program): Body[] {
	const isOne = (n: B.Node): n is B.BlockStatement =>
		n.type === 'BlockStatement' && find(n, (x): x is B.Node => !!ofPrototype(x)).length > 0;
	return [program, ...find(program, isOne)];
}

/** What a prototype gets under a name, as the member of a class. */
export function memberOf(
	name: string,
	value: B.Node | null,
	isStatic: boolean,
): B.ClassBody['body'][number] {
	const shared = { key: id(name), static: isStatic, computed: false, loc: value?.loc };
	if (value?.type === 'FunctionExpression' || value?.type === 'ObjectMethod') {
		const { params, body, async, generator } = value;
		const kind = value.type === 'ObjectMethod' ? value.kind : 'method';
		return { ...{ type: 'ClassMethod', kind, params, body, async, generator }, ...shared } as never;
	}
	// (`Dog.prototype.sound = () => 'woof';`)
	if (!isStatic && value?.type === 'ArrowFunctionExpression' && !usesThis(value)) {
		const { params, async, body: gives } = value;
		const body = gives.type === 'BlockStatement' ? gives : block([giveBack(gives)]);
		return { ...{ type: 'ClassMethod', kind: 'method', params, body, async }, ...shared } as never;
	}
	return { ...{ type: 'ClassProperty', value }, ...shared } as never;
}

/** `function mixin(C) { for (var k in E.prototype) C.prototype[k] = E.prototype[k]; return C; }`. */
function mixerOf(f: B.Node): { name: string; copy: B.Statement; param: string } | null {
	if (f.type !== 'FunctionDeclaration' || !f.id || f.params.length !== 1) return null;
	const param = nameOf(f.params[0]);
	const [first, last, more] = f.body.body;
	if (!param || !first || more) return null;
	if (last && !(last.type === 'ReturnStatement' && nameOf(last.argument) === param)) return null;
	const copy = copied(first);
	return ofPrototype(assigned(copy)?.arguments[0]) === param
		? { name: f.id.name, copy, param }
		: null;
}

/** The statements with each call of such a function, `mixin(Box);`, as what it does. */
function mixed(program: Body): B.Statement[] {
	const mixers = new Map(
		program.body.flatMap((s) => {
			const m = mixerOf(s);
			return m ? [[m.name, m] as const] : [];
		}),
	);
	if (!mixers.size) return program.body;
	const done = new Set<string>();
	const body = program.body.map((s) => {
		const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
		const mixer = e?.type === 'CallExpression' ? mixers.get(nameOf(e.callee)) : undefined;
		const to = e?.type === 'CallExpression' ? nameOf(e.arguments[0]) : '';
		if (!mixer || !to) return s;
		done.add(mixer.name);
		const made = copyOf(mixer.copy);
		rewrite(made, (n) => (nameOf(n) === mixer.param ? id(to) : undefined));
		return Object.assign(made, { loc: s.loc ?? null });
	});
	const names = find({ ...program, body }, (n): n is B.Identifier => n.type === 'Identifier');
	const isIdle = (name: string): boolean =>
		done.has(name) && names.filter((n) => n.name === name).length === 1;
	return body.filter((s) => !isIdle(mixerOf(s)?.name ?? ''));
}

/** What the file has given the prototype of a function before a statement, as a literal. */
function givenBefore(
	program: Body,
	at: B.Statement | undefined,
	of: string,
): B.ObjectExpression | undefined {
	const properties: B.ObjectExpression['properties'] = [];
	for (const s of program.body) {
		if (s === at) break;
		const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
		if (e?.type !== 'AssignmentExpression' || e.operator !== '=') continue;
		const { left, right } = e;
		if (ofPrototype(left) === of) {
			if (!isLiteral(right)) return undefined;
			const own = right.properties.filter((p) => keyName(p) !== 'constructor');
			properties.splice(0, properties.length, ...own);
		}
		if (left.type !== 'MemberExpression' || ofPrototype(left.object) !== of) continue;
		const name = keyName({ key: left.property, computed: left.computed } as unknown as B.Node);
		if (name === null) return undefined;
		if (name === 'constructor') continue;
		properties.push({ type: 'ObjectProperty', key: id(name), value: right } as B.ObjectProperty);
	}
	return properties.length ? ({ type: 'ObjectExpression', properties } as never) : undefined;
}

/** Writes the literals that prototypes get in the place of their names. */
export function prototypeMixins({ program }: HandFile): void {
	for (const body of bodiesOf(program)) mixedIn(body);
}

function mixedIn(program: Body): void {
	program.body = mixed(program).map(copied);
	const calls = program.body.flatMap((s) => assigned(s) ?? []);
	if (!calls.length) return;
	const literals = new Map<string, B.ObjectExpression>();
	for (const s of program.body) {
		const d = declared(s);
		if (d.type !== 'VariableDeclaration') continue;
		for (const v of d.declarations) if (isLiteral(v.init)) literals.set(nameOf(v.id), v.init);
	}
	const used = new Set<string>();
	for (const e of calls) {
		const [to, ...from] = e.arguments;
		const at = program.body.find((s) => assigned(s) === e);
		const all = from.map((a) =>
			isLiteral(a)
				? a
				: ofPrototype(a)
					? givenBefore(program, at, ofPrototype(a))
					: literals.get(nameOf(a)),
		);
		// (A list or an object in it would be the same one for every class.)
		const isPlain = all.every((o, i) =>
			o?.properties.every(
				(p) =>
					(o === from[i] && p.type === 'ObjectProperty' && !p.computed) ||
					p.type === 'ObjectMethod' ||
					(p.type === 'ObjectProperty' &&
						!p.computed &&
						(isFunction(p.value) || /^(?:String|Numeric|Boolean|Null)Literal$/.test(p.value.type))),
			),
		);
		if (!isPlain || !to) continue;
		for (const a of from) used.add(nameOf(a));
		const last = new Map<string, B.ObjectExpression['properties'][number]>();
		for (const o of all)
			for (const p of (copyOf(o as B.Expression) as B.ObjectExpression).properties)
				last.set(keyName(p) ?? '', p);
		// (`Box.prototype.off = ...` further on is the one that the class has.)
		for (const s of program.body.slice(program.body.indexOf(at as B.Statement) + 1)) {
			const later = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
			if (later?.type !== 'AssignmentExpression' || later.operator !== '=') continue;
			const { left } = later;
			if (left.type !== 'MemberExpression' || ofPrototype(left.object) !== ofPrototype(to))
				continue;
			last.delete(keyName({ key: left.property, computed: left.computed } as never) ?? '');
		}
		e.arguments = [to, { type: 'ObjectExpression', properties: [...last.values()] }] as never;
	}
	// A literal that only gave its methods away is gone.
	const names = find(program, (n): n is B.Identifier => n.type === 'Identifier').map((n) => n.name);
	rewrite(program, (n) => {
		if (n.type !== 'VariableDeclaration') return undefined;
		const isIdle = (v: B.VariableDeclarator): boolean =>
			used.has(nameOf(v.id)) && names.filter((name) => name === nameOf(v.id)).length === 1;
		if (!n.declarations.some(isIdle)) return undefined;
		n.declarations = n.declarations.filter((v) => !isIdle(v));
		return undefined;
	});
	program.body = program.body.filter(
		(s) => !(s.type === 'VariableDeclaration' && !s.declarations.length),
	);
}

/** Whether a value is the same wherever the file works it out: a literal or a function. */
export function standsAlone(value: B.Node): boolean {
	return (
		isFunction(value) ||
		!find(value, (n): n is B.Node =>
			/^(?:Identifier|ThisExpression|CallExpression|NewExpression)$/.test(n.type),
		).some((n) => !isKeyOnly(n, value))
	);
}

/** The name of a property in a literal, which is no variable. */
function isKeyOnly(n: B.Node, value: B.Node): boolean {
	return find(value, (p): p is B.ObjectProperty => p.type === 'ObjectProperty').some(
		(p) => p.key === n && !p.computed && !p.shorthand,
	);
}

/** `static level;`, which a statement further on gives its value. */
export const openStatic = (name: string): B.ClassBody['body'][number] => memberOf(name, null, true);

/** `P.prototype.twice = function () { ... };` after `class P {}`. */
function methodOf(
	s: B.Statement,
	classes: ReadonlyMap<string, B.ClassDeclaration>,
): { cls: B.ClassDeclaration; name: string; value: B.Node } | null {
	const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
	if (e?.type !== 'AssignmentExpression' || e.operator !== '=') return null;
	if (e.left.type !== 'MemberExpression' || e.left.computed) return null;
	const cls = classes.get(ofPrototype(e.left.object));
	const value = plain(e.right);
	return cls && (value.type === 'FunctionExpression' || standsAlone(value))
		? { cls, name: nameOf(e.left.property), value }
		: null;
}

/** `Log.level = 2;` after `class Log {}`, where the class does not say `static level` itself. */
function staticOf(
	s: B.Statement,
	classes: ReadonlyMap<string, B.ClassDeclaration>,
): { cls: B.ClassDeclaration; name: string; value: B.Node } | null {
	const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
	if (e?.type !== 'AssignmentExpression' || e.operator !== '=') return null;
	if (e.left.type !== 'MemberExpression' || e.left.computed) return null;
	const cls = classes.get(nameOf(e.left.object));
	const name = nameOf(e.left.property);
	if (!cls || !name || name === 'prototype') return null;
	// (One that a base says may have a setter.)
	for (let at: B.ClassDeclaration | undefined = cls; at; at = classes.get(nameOf(at.superClass))) {
		if (at.body.body.some((m) => keyName(m) === name)) return null;
		if (at.superClass && !classes.has(nameOf(at.superClass))) return null;
	}
	return { cls, name, value: plain(e.right) };
}

/** Gives a class the members that `Object.assign(Box.prototype, { ... })` puts on its prototype. */
export function classMixins({ program }: HandFile): void {
	const classes = new Map<string, B.ClassDeclaration>();
	for (const s of program.body) {
		const d = declared(s);
		if (d.type === 'ClassDeclaration' && d.id) classes.set(d.id.name, d);
	}
	program.body = program.body.filter((s) => {
		const own = staticOf(s, classes);
		if (own) {
			const isAlone = standsAlone(own.value);
			own.cls.body.body.push(isAlone ? memberOf(own.name, own.value, true) : openStatic(own.name));
			return !isAlone;
		}
		const method = methodOf(s, classes);
		if (method) {
			const { cls, name, value } = method;
			cls.body.body = cls.body.body.filter((m) => keyName(m) !== name);
			cls.body.body.push(memberOf(name, value, false));
			return false;
		}
		const [to, from] = assigned(s)?.arguments ?? [];
		const cls = classes.get(ofPrototype(to));
		if (!cls || !isLiteral(from) || from.properties.some((p) => p.type === 'SpreadElement'))
			return true;
		for (const p of from.properties as (B.ObjectMethod | B.ObjectProperty)[]) {
			const name = keyName(p);
			if (!name) return true;
			cls.body.body = cls.body.body.filter((m) => keyName(m) !== name);
			cls.body.body.push(memberOf(name, p.type === 'ObjectMethod' ? p : p.value, false));
		}
		return false;
	});
}
