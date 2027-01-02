// Classes as JavaScript had them before `class`: `function Box(n) { this.n = n; }` with its methods
// put on `Box.prototype`. Each becomes the class that it stands for.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { withoutUtil } from './common-modules';
import { withNew } from './calls-without-new';
import {
	callsOfBase,
	constructorOf,
	isMember,
	memberName,
	nameOf,
	ofPrototype,
	usesThis,
} from './constructor-bodies';
import { declared, type HandFile } from './files';
import {
	classMixins,
	memberOf,
	openStatic,
	prototypeMixins,
	standsAlone,
} from './prototype-mixins';
import { prototypeLoops } from './prototype-loops';
import { find, id, isFunction, keyName, member } from './rewrite';

/** What a statement at the top of a file does to a constructor function. */
interface Change {
	readonly of: string;
	readonly base?: string;
	readonly members?: readonly Part[];
}

export function constructorFunctions(files: readonly HandFile[]): void {
	for (const file of files) {
		prototypeLoops(file);
		prototypeMixins(file);
		inheriting(file);
	}
	for (const file of files) {
		unwrap(file);
		inBody(file.program, file.program);
		const isBlock = (n: B.Node): n is B.BlockStatement => n.type === 'BlockStatement';
		for (const b of find(file.program, isBlock)) inBody(b, b);
		withoutUtil(file);
		classMixins(file);
	}
	withNew(files.map((f) => f.program));
}

/** Whether a function gives its first argument, a constructor, the second as its base. */
function isInheriting(f: B.Node | null | undefined): boolean {
	if (!f || !isFunction(f) || f.params.length !== 2 || f.body.type !== 'BlockStatement')
		return false;
	const [c, p] = f.params.map(nameOf);
	const changes = f.body.body.map(changeOf);
	// (`C.super_ = P` says it once more.)
	const isSaid = (m: Part): boolean => m.name === 'super_' && nameOf(m.value) === p;
	return (
		changes.every((x) => x?.of === c && (x?.base ? x.base === p : !!x?.members?.every(isSaid))) &&
		changes.some((x) => x?.base)
	);
}

/** `function extend(C, P) { C.prototype = Object.create(P.prototype); }` with its calls `extend(Dog, Animal);`. */
function inheriting({ program }: HandFile): void {
	const made = new Set<string>();
	if (!find(program, (n): n is B.Node => ofPrototype(n) !== null).length) return;
	// (A program that asks for `super_` has to find it.)
	const asks = (n: B.Node): boolean => isMember(n) && memberName(n) === 'super_';
	const isRead = find(program, (n): n is B.Node => asks(n)).length > 1;
	const isIt = (f: B.Node | null | undefined): boolean => !isRead && isInheriting(f);
	program.body = program.body.filter((s) => {
		if (s.type === 'FunctionDeclaration' && s.id && isIt(s)) {
			made.add(s.id.name);
			return false;
		}
		if (s.type !== 'VariableDeclaration') return true;
		s.declarations = s.declarations.filter((v) => {
			const name = nameOf(v.id);
			if (name && isIt(v.init)) {
				made.add(name);
				return false;
			}
			// `var util = { inherits: function (C, P) { ... } };`
			if (!name || v.init?.type !== 'ObjectExpression') return true;
			v.init.properties = v.init.properties.filter((p) => {
				const isOne = p.type !== 'SpreadElement' && isIt(p.type === 'ObjectMethod' ? p : p.value);
				if (isOne) made.add(`${name}.${keyName(p)}`);
				return !isOne;
			});
			return true;
		});
		return s.declarations.length > 0;
	});
	if (!made.size) return;
	for (const s of program.body) {
		const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
		if (e?.type !== 'CallExpression') continue;
		const f = e.callee;
		const name = isMember(f) ? `${nameOf(f.object)}.${memberName(f)}` : (nameOf(f) ?? '');
		// (As Node's `util.inherits(Dog, Animal)`.)
		if (made.has(name)) e.callee = member(id('util'), 'inherits');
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
		if (c.base && functions.has(c.base)) made.add(c.base);
		if (c.base || c.members?.some((m) => !m.isStatic) || !c.members?.length) made.add(c.of);
	}
	const isOpen = find(program, (n): n is B.Node => isOpenNew(n)).length > 0;
	for (const [name, f] of functions)
		if (
			usesThis(f.body) &&
			((isOpen && /^[A-Z]/.test(name)) || find(program, (n): n is B.Node => isNew(n, name)).length)
		)
			made.add(name);
	if (!made.size) return;
	const classes = new Map<string, B.ClassDeclaration>();
	for (const name of made)
		classes.set(name, classOf(name, functions.get(name) as B.FunctionDeclaration));
	// (`Box.all = [a, b];` is worked out where it stands.)
	const later = new Set<B.Statement>();
	for (const [s, c] of changes) {
		const cls = classes.get(c.of);
		if (!cls) continue;
		if (c.base) cls.superClass = id(c.base);
		for (const m of c.members ?? []) {
			if (!m.isStatic || standsAlone(m.value))
				cls.body.body.push(memberOf(m.name, m.value, m.isStatic));
			else {
				cls.body.body.push(openStatic(m.name));
				later.add(s);
			}
		}
	}
	for (const cls of classes.values()) {
		constructorOf(cls, classes);
		callsOfBase(cls, classes);
	}
	holder.body = holder.body.flatMap((s) => {
		const c = changes.get(s);
		if (c && classes.has(c.of)) return later.has(s) ? [s] : [];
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

/** `new kinds[name](...)`, which may make an object with any of the functions. */
const isOpenNew = (n: B.Node): boolean =>
	n.type === 'NewExpression' && n.callee.type === 'MemberExpression' && n.callee.computed;

const isNew = (n: B.Node, name: string): boolean =>
	n.type === 'NewExpression' && nameOf(n.callee) === name;

function classOf(name: string, f: B.FunctionDeclaration): B.ClassDeclaration {
	const made = {
		...{ type: 'ClassMethod', kind: 'constructor', key: id('constructor'), params: f.params },
		...{ body: f.body, static: false, computed: false, loc: f.loc },
	} as unknown as B.ClassMethod;
	return {
		...{ type: 'ClassDeclaration', id: id(name), superClass: null, loc: f.loc },
		// (The name that it was written with: see namespaced-classes.ts.)
		body: { type: 'ClassBody', body: [made], named: (f.body as { named?: string }).named },
	} as unknown as B.ClassDeclaration;
}
