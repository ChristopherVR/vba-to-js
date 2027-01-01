// What evaluating TypeScript reads and changes, as names of places: `v:i` a variable of a function,
// `m:total` one of a module, `p:n` a property of that name (of any object), `e` the items of arrays,
// Maps and Sets, `out` what is printed, and `?` whatever code of nobody's knowledge does. Two parts of
// an expression can swap only when neither changes a place the other uses. Calls count as what the
// functions they may reach do (`functions.ts`).
import type * as B from '@babel/types';
import { isFunction, isNode } from '../desugar/rewrite';
import { bare } from '../substitutes/bare';
import { CHANGES, PURE_GLOBALS, PURE_METHODS, PURE_OBJECTS, PURE_SUPPORT } from './library-effects';

export interface Effects {
	readonly reads: ReadonlySet<string>;
	readonly writes: ReadonlySet<string>;
}

/** The effects found directly in some code, and the functions it may call. */
export interface Found {
	readonly reads: Set<string>;
	readonly writes: Set<string>;
	readonly calls: Set<B.Node>;
}

/** The functions of the program by the names that reach them. */
export interface Callables {
	/** Functions a plain name can stand for. */
	named(name: string): readonly B.Node[];
	/** Methods (and functions held in fields) of a name. */
	method(name: string): readonly B.Node[];
	getter(name: string): readonly B.Node[];
	setter(name: string): readonly B.Node[];
	/** What making an object of a class runs, or null for a class that is not the program's. */
	created(name: string): readonly B.Node[] | null;
	/** Every function that can be a value. */
	values(): readonly B.Node[];
}

/** What the place of some code tells of its names and values. */
export interface Surroundings {
	/** The place a variable's name stands for. */
	variable(name: string): string;
	/** The variable of a module that `name.member` is, when `name` is a module. */
	ofModule(name: string, member: string): string | null;
	/** Whether a value has no parts that could change: a text, a number, a Boolean. */
	isPrimitive(e: B.Node): boolean;
	isArray(e: B.Node): boolean;
	/** Whether a value is an object of the program, whose methods are not the library's. */
	isOwn(e: B.Node): boolean;
	/** Whether a variable (or `this`) holds something made in this code, which no other code has yet. */
	isFresh(name: string): boolean;
}

const VISITED =
	/^(?:loc|from|extra|typeAnnotation|typeParameters|typeArguments|returnType|\w+Comments)$/;

/** Collects the effects of code. */
export class EffectFinder {
	readonly found: Found = { reads: new Set(), writes: new Set(), calls: new Set() };

	constructor(
		private readonly callables: Callables,
		private readonly at: Surroundings,
	) {}

	visit(n: B.Node | null | undefined): void {
		if (!n || isFunction(n)) return;
		switch (n.type) {
			case 'Identifier':
				if (!this.at.isPrimitive(n)) this.found.reads.add('shared');
				this.found.reads.add(this.at.variable(n.name));
				return;
			case 'ThisExpression':
				if (!this.isFresh(n)) this.found.reads.add('shared');
				return;
			case 'MemberExpression':
			case 'OptionalMemberExpression':
				return this.member(n);
			case 'CallExpression':
			case 'OptionalCallExpression':
				return this.call(n);
			case 'NewExpression':
				return this.create(n);
			case 'AssignmentExpression':
				if (n.operator !== '=') this.visit(n.left);
				this.visit(n.right);
				return this.store(n.left);
			case 'UpdateExpression':
				this.visit(n.argument);
				return this.store(n.argument);
			case 'UnaryExpression':
				this.visit(n.argument);
				if (n.operator === 'delete') this.store(n.argument);
				return;
			case 'BinaryExpression':
				this.children(n);
				// (`'a' in o` asks for a property, which a `delete` takes away.)
				if (n.operator === 'in') this.contents(n.right);
				return;
			case 'TemplateLiteral':
				for (const e of n.expressions) {
					this.visit(e);
					this.contents(e);
					if (!this.at.isPrimitive(e)) this.run(this.callables.method('toString'));
				}
				return;
			case 'SpreadElement':
				this.visit(n.argument);
				return this.walk(n.argument);
			case 'ForOfStatement':
			case 'ForInStatement':
				this.walk(n.right);
				if (n.left.type !== 'VariableDeclaration') this.store(n.left);
				this.visit(n.right);
				return this.visit(n.body);
			case 'VariableDeclarator':
				this.visit(n.init);
				if (n.id.type !== 'Identifier' && n.init) this.contents(n.init);
				return this.patternDefaults(n.id);
			case 'ObjectProperty':
				if (n.computed) this.visit(n.key);
				return this.visit(n.value);
			case 'ThrowStatement':
				this.found.writes.add('throw');
				return this.visit(n.argument);
			case 'CatchClause':
				return this.visit(n.body);
			case 'LabeledStatement':
				return this.visit(n.body);
			case 'BreakStatement':
			case 'ContinueStatement':
			case 'ClassDeclaration':
			case 'ClassExpression':
				return;
			case 'YieldExpression':
				this.unknown();
				return this.visit(n.argument);
			default:
				this.children(n);
		}
	}

	children(n: B.Node): void {
		for (const [key, value] of Object.entries(n)) {
			if (VISITED.test(key)) continue;
			if (Array.isArray(value)) for (const item of value) isNode(item) && this.visit(item);
			else if (isNode(value)) this.visit(value);
		}
	}

	private isFresh(e: B.Node): boolean {
		return e.type === 'Identifier'
			? this.at.isFresh(e.name)
			: e.type === 'ThisExpression' && this.at.isFresh('this');
	}

	/** Reads the parts of a value, for a text of it or a walk through it. */
	private contents(e: B.Node): void {
		if (this.at.isPrimitive(e) || this.isFresh(e)) return;
		this.found.reads.add('e');
		if (!this.at.isArray(e)) this.found.reads.add('p:*');
	}

	/** Goes through the items of a value, which may be what a generator gives. */
	private walk(e: B.Node): void {
		this.contents(e);
		if (!this.at.isArray(e) && !this.at.isPrimitive(e)) this.run(this.callables.method('next'));
	}

	private run(functions: readonly B.Node[]): void {
		for (const f of functions) this.found.calls.add(f);
	}

	private unknown(): void {
		this.found.reads.add('?');
		this.found.writes.add('?');
		this.run(this.callables.values());
	}

	private member(n: B.MemberExpression | B.OptionalMemberExpression): void {
		const { object } = n;
		if (!n.computed && n.property.type === 'Identifier' && object.type === 'Identifier') {
			const variable = this.at.ofModule(object.name, n.property.name);
			if (variable) return void this.found.reads.add(variable).add('shared');
		}
		this.visit(object);
		if (n.computed) this.visit(n.property);
		if (!this.isFresh(object)) for (const place of this.own(n)) this.found.reads.add(place);
		if (!n.computed && n.property.type === 'Identifier')
			this.run(this.callables.getter(n.property.name));
	}

	/** The places a member itself is, without what it is a member of. */
	own(n: B.MemberExpression | B.OptionalMemberExpression): string[] {
		if (n.computed) {
			if (this.at.isPrimitive(n.object)) return [];
			return this.at.isArray(n.object) ? ['e'] : ['e', 'p:*'];
		}
		const name = n.property.type === 'Identifier' ? n.property.name : '*';
		if (this.at.isPrimitive(n.object)) return [];
		return name === 'length' || name === 'size' ? ['e', `p:${name}`] : [`p:${name}`];
	}

	private store(target: B.Node): void {
		const t = bare(target);
		switch (t.type) {
			case 'Identifier':
				this.found.writes.add(this.at.variable(t.name));
				return;
			case 'MemberExpression': {
				const { object, property } = t;
				if (object.type === 'Identifier' && !t.computed && property.type === 'Identifier') {
					const variable = this.at.ofModule(object.name, property.name);
					if (variable) return void this.found.writes.add(variable);
				}
				this.visit(object);
				if (t.computed) this.visit(property);
				if (this.isFresh(object)) return;
				for (const place of this.own(t)) this.found.writes.add(place);
				if (!t.computed && property.type === 'Identifier')
					this.run(this.callables.setter(property.name));
				return;
			}
			case 'ArrayPattern':
				for (const e of t.elements) if (e) this.store(e);
				return;
			case 'ObjectPattern':
				for (const p of t.properties)
					this.store(p.type === 'RestElement' ? p.argument : (p.value as B.Node));
				return;
			case 'AssignmentPattern':
				this.visit(t.right);
				return this.store(t.left);
			case 'RestElement':
				return this.store(t.argument);
			default:
				return this.visit(t);
		}
	}

	/** The default values in a declared pattern. */
	private patternDefaults(p: B.Node): void {
		if (p.type === 'AssignmentPattern') {
			this.visit(p.right);
			this.patternDefaults(p.left);
		} else if (p.type === 'ArrayPattern') {
			for (const e of p.elements) if (e) this.patternDefaults(e);
		} else if (p.type === 'ObjectPattern')
			for (const o of p.properties) if (o.type === 'ObjectProperty') this.patternDefaults(o.value);
	}

	private create(n: B.NewExpression): void {
		for (const a of n.arguments) this.visit(a);
		const name = n.callee.type === 'Identifier' ? n.callee.name : null;
		const own = name === null ? null : this.callables.created(name);
		if (own) return this.run(own);
		if (name === null || !PURE_OBJECTS.has(name)) return this.unknown();
		if (n.arguments[0]) this.walk(n.arguments[0]);
	}

	private call(n: B.CallExpression | B.OptionalCallExpression): void {
		const callee = bare(n.callee);
		for (const a of n.arguments) this.visit(a);
		if (isFunction(callee)) return this.run([callee]);
		if (callee.type === 'Identifier') return this.callName(callee.name, n);
		if (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression') {
			this.visit(callee);
			return this.unknown();
		}
		const { object, property } = callee;
		if (callee.computed || property.type !== 'Identifier') {
			this.visit(callee);
			return this.unknown();
		}
		this.callMember(object, property.name, n);
	}

	private callName(name: string, n: B.CallExpression | B.OptionalCallExpression): void {
		const functions = this.callables.named(name);
		// The name of a declared function always stands for it.
		if (!functions.length || functions.some((f) => f.type !== 'FunctionDeclaration'))
			this.found.reads.add(this.at.variable(name));
		if (functions.length) return this.run(functions);
		if (!PURE_GLOBALS.has(name) && !PURE_SUPPORT.test(name)) return this.unknown();
		for (const a of n.arguments) this.contents(a);
	}

	private callMember(
		object: B.Node,
		name: string,
		n: B.CallExpression | B.OptionalCallExpression,
	): void {
		const { reads, writes } = this.found;
		const global = object.type === 'Identifier' ? object.name : '';
		if (global === 'console') {
			writes.add('out');
			for (const a of n.arguments) this.contents(a);
			return;
		}
		if (global === 'Math') return name === 'random' ? void writes.add('random') : undefined;
		if (global === 'Date' && name === 'now') return void reads.add('time');
		if (/^(?:Object|JSON|Array|Number|String|Reflect|BigInt|Symbol|Date)$/.test(global)) {
			for (const a of n.arguments) this.contents(a);
			this.callbacks(n);
			if (/^(?:assign|define|set|delete)/.test(name)) writes.add('p:*').add('e');
			return;
		}
		const own = this.callables.method(name);
		if (object.type === 'Identifier') {
			const functions = this.callables.named(name);
			if (this.at.ofModule(object.name, name) && functions.length) return this.run(functions);
		}
		if (object.type !== 'Super') this.visit(object);
		this.run(own);
		if (own.length && (object.type === 'ThisExpression' || this.at.isOwn(object))) return;
		const changes = CHANGES.test(name);
		if (!changes && !PURE_METHODS.has(name)) return own.length ? undefined : this.unknown();
		if (!this.at.isPrimitive(object)) this.contents(object);
		if (changes && !this.isFresh(object)) writes.add('e');
		// `text.replace(pattern, f)` and `xs.map(f)` call what they are given.
		this.callbacks(n);
	}

	/** Functions given to the library, which calls them. */
	private callbacks(n: B.CallExpression | B.OptionalCallExpression): void {
		for (const a of n.arguments) {
			if (isFunction(a)) this.run([a]);
			else if (a.type === 'Identifier') this.run(this.callables.named(a.name));
			else if (a.type === 'MemberExpression' && a.property.type === 'Identifier' && !a.computed)
				this.run(this.callables.method(a.property.name));
		}
	}
}

/**
 * Code that takes nothing from outside, `listOf(take(2, [7, 8, 9]))`: whatever arrays and objects it
 * reads or changes, it made itself.
 */
export function ofItsOwn({ reads, writes }: Effects): Effects {
	const outside = (s: ReadonlySet<string>): Set<string> =>
		new Set([...s].filter((p) => p !== 'shared' && !(alone && (p === 'e' || p.startsWith('p:')))));
	const alone = !reads.has('shared') && !reads.has('?');
	return { reads: outside(reads), writes: outside(writes) };
}

/** Whether a place in one set is, or may be, a place in the other. */
export function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
	const shared = (s: ReadonlySet<string>): boolean => [...s].some((p) => !p.startsWith('v:'));
	if ((a.has('?') && shared(b)) || (b.has('?') && shared(a))) return true;
	const property = (s: ReadonlySet<string>): boolean => [...s].some((p) => p.startsWith('p:'));
	if ((a.has('p:*') && property(b)) || (b.has('p:*') && property(a))) return true;
	for (const place of a) if (b.has(place)) return true;
	return false;
}

/** Whether the order of two parts of an expression shows. */
export const conflict = (a: Effects, b: Effects): boolean =>
	overlap(a.writes, b.writes) ||
	overlap(a.writes, b.reads) ||
	overlap(a.reads, b.writes) ||
	(a.writes.has('throw') && b.writes.size > 0) ||
	(b.writes.has('throw') && a.writes.size > 0);
