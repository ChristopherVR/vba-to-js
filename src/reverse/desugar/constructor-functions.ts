// Classes as JavaScript had them before `class`: `function Box(n) { this.n = n; }` with its methods
// put on `Box.prototype`. Each becomes the class that it stands for.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { withoutUtil } from './common-modules';
import { callable, withNew } from './calls-without-new';
import { declared, type HandFile } from './files';
import { find, id, isFunction, keyName, member, rewrite } from './rewrite';

type Member = B.MemberExpression;

const isMember = (n: B.Node | null | undefined): n is Member => n?.type === 'MemberExpression';

const nameOf = (n: B.Node | null | undefined): string | null =>
	n?.type === 'Identifier' ? n.name : null;

const memberName = (e: Member): string | null =>
	keyName({ key: e.property, computed: e.computed } as unknown as B.Node);

/** `Box` of `Box.prototype`. */
const ofPrototype = (e: B.Node | null | undefined): string | null =>
	isMember(e) && memberName(e) === 'prototype' ? nameOf(e.object) : null;

/** What a statement at the top of a file does to a constructor function. */
interface Change {
	readonly of: string;
	readonly base?: string;
	readonly members?: readonly Part[];
}

export function constructorFunctions(files: readonly HandFile[]): void {
	for (const file of files) inheriting(file);
	for (const file of files) {
		unwrap(file);
		inBody(file.program, file.program);
		const isBlock = (n: B.Node): n is B.BlockStatement => n.type === 'BlockStatement';
		for (const b of find(file.program, isBlock)) inBody(b, b);
		withoutUtil(file);
	}
	withNew(files.map((f) => f.program));
}

/** `function extend(C, P) { C.prototype = Object.create(P.prototype); }` with its calls `extend(Dog, Animal);`. */
function inheriting({ program }: HandFile): void {
	const made = new Set<string>();
	for (const s of program.body) {
		if (s.type !== 'FunctionDeclaration' || !s.id || s.params.length !== 2) continue;
		const [c, p] = s.params.map(nameOf);
		const changes = s.body.body.map(changeOf);
		const isIt = changes.every(
			(x) => x?.of === c && (x?.base ? x.base === p : !x?.members?.length),
		);
		if (isIt && changes.some((x) => x?.base)) made.add(s.id.name);
	}
	if (!made.size) return;
	program.body = program.body.filter(
		(s) => !(s.type === 'FunctionDeclaration' && s.id && made.has(s.id.name)),
	);
	for (const s of program.body) {
		const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
		// (As Node's `util.inherits(Dog, Animal)`.)
		if (e?.type === 'CallExpression' && made.has(nameOf(e.callee) ?? ''))
			e.callee = member(id('util'), 'inherits');
	}
}

/** `var Box = (function () { function Box() {} ...; return Box; })();`: what it holds, without it. */
function unwrap({ program }: HandFile): void {
	const taken = new Set(program.body.flatMap((s) => namesOf(declared(s))));
	program.body = program.body.flatMap((s) => {
		const [v, other] = s.type === 'VariableDeclaration' ? s.declarations : [];
		const made = v?.init ? plain(v.init) : null;
		if (!v || other || made?.type !== 'CallExpression' || made.arguments.length) return [s];
		const f = plain(made.callee);
		if (f.type !== 'FunctionExpression' || f.params.length) return [s];
		const body = f.body.body;
		const last = body.at(-1);
		const name = nameOf(v.id);
		if (last?.type !== 'ReturnStatement' || !name || nameOf(last.argument) !== name) return [s];
		const inner = body.slice(0, -1);
		const isBox = inner.some((x) => x.type === 'FunctionDeclaration' && x.id?.name === name);
		const clash = inner.flatMap(namesOf).some((n) => n !== name && taken.has(n));
		return isBox && !clash && inner.every((x) => x.type === 'FunctionDeclaration' || changeOf(x))
			? inner
			: [s];
	});
}

const namesOf = (s: B.Node): string[] => {
	if (s.type === 'VariableDeclaration') return s.declarations.flatMap((v) => nameOf(v.id) ?? []);
	const own = nameOf((s as { id?: B.Node | null }).id);
	return own ? [own] : [];
};

type Part = { name: string; value: B.Node; isStatic: boolean };

/** The members in an object literal that stands for a prototype. */
function partsOf(e: B.Node | null | undefined): Part[] | null {
	if (e?.type !== 'ObjectExpression') return null;
	const members = e.properties.map((p) => {
		const key = p.type === 'SpreadElement' ? null : keyName(p);
		return key && { name: key, value: p.type === 'ObjectProperty' ? p.value : p, isStatic: false };
	});
	return members.every((m) => !!m) ? members.filter((m) => m.name !== 'constructor') : null;
}

/** `Object.defineProperty(Box.prototype, 'size', { get: function () { ... } })`. */
function read({ arguments: [, name, how] }: B.CallExpression): Part | null {
	if (name?.type !== 'StringLiteral' || how?.type !== 'ObjectExpression') return null;
	const get = partsOf(how)?.find((p) => p.name === 'get')?.value;
	const isOnly = how.properties.every(
		(p) => p.type !== 'SpreadElement' && /^(?:get|enumerable|configurable)$/.test(keyName(p) ?? ''),
	);
	if (!isOnly || (get?.type !== 'FunctionExpression' && get?.type !== 'ObjectMethod')) return null;
	const value = { ...get, type: 'ObjectMethod', kind: 'get' } as B.ObjectMethod;
	return { name: name.value, value, isStatic: false };
}

/** `Box.prototype.add = ...`, `Box.prototype = ...`, `Box.make = ...` and the ways to say a base. */
function changeOf(s: B.Node): Change | null {
	if (s.type !== 'ExpressionStatement') return null;
	const e = plain(s.expression);
	if (e.type === 'CallExpression' && isMember(e.callee)) {
		const [a, b] = e.arguments;
		const called = memberName(e.callee);
		if (called === 'setPrototypeOf' && nameOf(e.callee.object) === 'Object') {
			const [of, base] = [ofPrototype(a), ofPrototype(b)];
			return of && base ? { of, base } : null;
		}
		const of = ofPrototype(a);
		if (nameOf(e.callee.object) === 'Object' && of) {
			const members =
				called === 'assign' ? partsOf(b) : called === 'defineProperty' ? [read(e)] : [];
			return members?.length && members.every((m) => !!m) ? { of, members } : null;
		}
		const [own, base] = [nameOf(a), nameOf(b)];
		return called === 'inherits' && own && base ? { of: own, base } : null;
	}
	if (e.type !== 'AssignmentExpression' || e.operator !== '=' || !isMember(e.left)) return null;
	const name = memberName(e.left);
	const right = plain(e.right);
	const whole = ofPrototype(e.left);
	if (whole) {
		const members = partsOf(right);
		if (members) return { of: whole, members };
		const isMade =
			right.type === 'CallExpression' &&
			isMember(right.callee) &&
			memberName(right.callee) === 'create' &&
			nameOf(right.callee.object) === 'Object';
		const base = isMade
			? ofPrototype(right.arguments[0])
			: right.type === 'NewExpression'
				? nameOf(right.callee)
				: null;
		return base ? { of: whole, base } : null;
	}
	if (!name) return null;
	const of = ofPrototype(e.left.object);
	if (of)
		return name === 'constructor'
			? { of, members: [] }
			: { of, members: [{ name, value: right, isStatic: false }] };
	const own = nameOf(e.left.object);
	return own && name !== 'prototype'
		? { of: own, members: [{ name, value: right, isStatic: true }] }
		: null;
}

/** The constructor functions that stand in one list of statements, of a file or a function. */
function inBody(holder: { body: B.Statement[] }, program: B.Node): void {
	const functions = new Map<string, B.FunctionDeclaration>();
	for (const s of holder.body) {
		const d = declared(s);
		if (d.type === 'FunctionDeclaration' && d.id && !d.async && !d.generator)
			functions.set(d.id.name, d);
		// `var Box = function () { ... };`
		const [v, other] = d.type === 'VariableDeclaration' ? d.declarations : [];
		if (v && !other && v.init?.type === 'FunctionExpression' && nameOf(v.id))
			functions.set(nameOf(v.id) as string, v.init as unknown as B.FunctionDeclaration);
	}
	const changes = new Map<B.Statement, Change>();
	const made = new Set<string>();
	for (const s of holder.body) {
		const c = changeOf(s);
		if (!c || !functions.has(c.of)) continue;
		changes.set(s, c);
		if (c.base || c.members?.some((m) => !m.isStatic) || !c.members?.length) made.add(c.of);
	}
	for (const [name, f] of functions)
		if (usesThis(f.body) && find(program, (n): n is B.Node => isNew(n, name)).length)
			made.add(name);
	if (!made.size) return;
	const classes = new Map<string, B.ClassDeclaration>();
	for (const name of made)
		classes.set(name, classOf(name, functions.get(name) as B.FunctionDeclaration));
	for (const [, c] of changes) {
		const cls = classes.get(c.of);
		if (!cls) continue;
		if (c.base) cls.superClass = id(c.base);
		for (const m of c.members ?? []) cls.body.body.push(memberOf(m.name, m.value, m.isStatic));
	}
	for (const cls of classes.values()) constructorOf(cls);
	holder.body = holder.body.flatMap((s) => {
		const c = changes.get(s);
		if (c && classes.has(c.of)) return [];
		const d = declared(s);
		const name = namesOf(d)[0] ?? '';
		const cls = classes.get(name);
		const isIt =
			cls &&
			(d === functions.get(name) || (d.type === 'VariableDeclaration' && functions.has(name)));
		if (!isIt) return [s];
		if (d === s) return [cls];
		(s as B.ExportNamedDeclaration).declaration = cls;
		return [s];
	});
}

const isNew = (n: B.Node, name: string): boolean =>
	n.type === 'NewExpression' && nameOf(n.callee) === name;

/** Whether a function uses its own `this`. */
const usesThis = (body: B.Node): boolean =>
	find(
		body,
		(n) => n.type === 'ThisExpression',
		(n) => !isFunction(n) || n.type === 'ArrowFunctionExpression',
	).length > 0;

function classOf(name: string, f: B.FunctionDeclaration): B.ClassDeclaration {
	const made = {
		...{ type: 'ClassMethod', kind: 'constructor', key: id('constructor'), params: f.params },
		...{ body: f.body, static: false, computed: false, loc: f.loc },
	} as unknown as B.ClassMethod;
	return {
		...{ type: 'ClassDeclaration', id: id(name), superClass: null, loc: f.loc },
		body: { type: 'ClassBody', body: [made] },
	} as unknown as B.ClassDeclaration;
}

export function memberOf(
	name: string,
	value: B.Node,
	isStatic: boolean,
): B.ClassBody['body'][number] {
	const shared = { key: id(name), static: isStatic, computed: false, loc: value.loc };
	if (value.type === 'FunctionExpression' || value.type === 'ObjectMethod') {
		const { params, body, async, generator } = value;
		const kind = value.type === 'ObjectMethod' ? value.kind : 'method';
		return { ...{ type: 'ClassMethod', kind, params, body, async, generator }, ...shared } as never;
	}
	return { ...{ type: 'ClassProperty', value }, ...shared } as never;
}

/** Writes what a constructor says of its base as `super(...)`, and functions it keeps as arrows. */
function constructorOf(cls: B.ClassDeclaration): void {
	const base = nameOf(cls.superClass);
	const [made] = cls.body.body as [B.ClassMethod];
	const own = (cls.id as B.Identifier).name;
	let isCalled = false;
	// `if (!(this instanceof Box)) return new Box();`: a class is never called without `new`.
	const body = made.body.body.filter((s) => !(s.type === 'IfStatement' && asksForNew(s, own)));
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
				: given.map((a) => ({ type: 'SpreadElement', argument: a }) as B.SpreadElement);
		return { ...n, callee: { type: 'Super' }, arguments: args } as B.CallExpression;
	});
	if (base && !isCalled)
		made.body.body.unshift({
			type: 'ExpressionStatement',
			expression: { type: 'CallExpression', callee: { type: 'Super' }, arguments: [] },
		} as unknown as B.ExpressionStatement);
}

function asksForNew({ test, alternate }: B.IfStatement, own: string): boolean {
	if (alternate || test.type !== 'UnaryExpression' || test.operator !== '!') return false;
	const of = plain(test.argument);
	return (
		of.type === 'BinaryExpression' &&
		of.operator === 'instanceof' &&
		of.left.type === 'ThisExpression' &&
		nameOf(of.right) === own
	);
}
