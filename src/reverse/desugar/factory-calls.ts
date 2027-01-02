// One call of a function that makes a class (see class-factories.ts): its statements with what the
// call gives in the place of its parameters, and the class under the name that the call gives it.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { NameAllocator } from '../names-alloc';
import { isMember, memberName, nameOf, ofPrototype } from './constructor-bodies';
import { settle } from './factory-arguments';
import { assignmentOf, copies, defaults, joined, throughEmpty, unrolled } from './factory-parts';
import { withSuper } from './factory-super';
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
	store,
	variable,
} from './rewrite';
import { patternNames } from './steps/bindings';

export type Written =
	| B.FunctionDeclaration
	| B.FunctionExpression
	| B.ArrowFunctionExpression
	| B.ObjectMethod
	| B.ClassMethod;

export interface Expanded {
	readonly body: B.Statement[];
	/** What `Child.__super__` is the prototype of. */
	readonly base: string | null;
	/** The classes whose static members the class copies. */
	readonly inherits: readonly string[];
}

const isOwn = (n: B.Node): boolean => !isFunction(n) || n.type === 'ArrowFunctionExpression';

const isNamed = (n: B.Node): n is B.Identifier => n.type === 'Identifier';

const isMissing = (n: B.Node | undefined): boolean => nameOf(n) === 'undefined';

/** Whether an identifier says what a member or a key is called, not a variable. */
const isLabel = (parent: B.Node | null, key: string): boolean =>
	(parent?.type === 'MemberExpression' && key === 'property' && !parent.computed) ||
	(key === 'key' && !!parent && !(parent as B.ObjectProperty).computed);

/** Puts other expressions in the place of names. */
function replace(body: B.Node, by: ReadonlyMap<string, B.Expression>): void {
	rewrite(body, (n, parent, key) => {
		if (n.type === 'ObjectProperty' && n.shorthand && by.has(nameOf(n.value) ?? ''))
			n.shorthand = false;
		if (n.type !== 'Identifier' || isLabel(parent, key)) return undefined;
		const to = by.get(n.name);
		return to ? copyOf(to) : undefined;
	});
}

/** What statements declare. */
const namesIn = (body: readonly B.Statement[]): string[] =>
	body.flatMap((s) =>
		s.type === 'VariableDeclaration'
			? s.declarations.flatMap((v) => patternNames(v.id).map((n) => n.name))
			: s.type === 'FunctionDeclaration' || s.type === 'ClassDeclaration'
				? (s.id?.name ?? [])
				: [],
	);

/** Whether making a value does nothing else, and reads nothing that can change. */
const isPure = (e: B.Expression): boolean =>
	/^(?:Object|Array|Function|ArrowFunction|Class)Expression$|Literal$/.test(e.type) &&
	!find(
		e,
		(n): n is B.Node =>
			/^(?:(?:Optional)?Call|New|Update|Assignment|Await)Expression$/.test(n.type),
		(n) => !isFunction(n),
	).length;

/** `Parent` of `Child.prototype = Object.create(Parent.prototype)`. */
function baseOf(body: readonly B.Statement[], name: string): string | null {
	for (const s of body) {
		const a = assignmentOf(s);
		if (!a || ofPrototype(a.left) !== name) continue;
		const e = plain(a.right);
		if (e.type === 'CallExpression') return ofPrototype(e.arguments[0]) ?? null;
	}
	return null;
}

/** `var P = this, C = function () {};` as two statements. */
const single = (s: B.Statement): B.Statement[] =>
	s.type === 'VariableDeclaration' ? s.declarations.map((v) => ({ ...s, declarations: [v] })) : [s];

export class Expansion {
	constructor(
		private readonly program: B.Program,
		private readonly names: NameAllocator,
		private readonly f: Written,
		/** The name of the class. */
		private readonly name: string,
		/** What the function is a member of. */
		private readonly on: B.Identifier | null,
		/** The variables of the program that are changed somewhere. */
		private readonly written: ReadonlySet<string>,
	) {}

	/** Whether an expression means the same wherever it stands. */
	private readonly isFixed = (e: B.Expression): boolean =>
		/^(?:String|Numeric|Boolean|Null)Literal$/.test(e.type) ||
		(e.type === 'Identifier' && !this.written.has(e.name));

	of(args: readonly B.Node[]): Expanded | null {
		const isSuper = (n: B.Node): n is B.Node => isMember(n) && memberName(n) === '_super';
		if (find(this.f.body, isSuper).length) return withSuper(this.f, this.name, this.on, args);
		const f = copyOf(this.f);
		const asks = (n: B.Node): n is B.Node => nameOf(n) === 'arguments';
		if (find(f.body, asks, isOwn).length || !this.isOpen(f)) return null;
		const isThis = (n: B.Node): n is B.Node => n.type === 'ThisExpression';
		if (!this.on && find(f.body, isThis, isOwn).length) return null;
		const { on } = this;
		rewrite(f.body, (n) => {
			if (!isOwn(n)) return false;
			return on && isThis(n) ? copyOf(on) : undefined;
		});
		const given = this.given(f, args);
		if (!given) return null;
		const whole = f.body as B.BlockStatement;
		if (!this.start(whole, given)) return null;
		const before = this.fill(whole, given);
		if (!before) return null;
		const child = nameOf((whole.body.at(-1) as B.ReturnStatement).argument) as string;
		const body = throughEmpty(joined(whole.body.slice(0, -1).flatMap(single)));
		const rest = this.fresh(body, child);
		return this.finished([...before, ...rest]);
	}

	/** Declares the class where the function gives back an expression, or what it was given. */
	private start(whole: B.BlockStatement, given: Map<string, B.Expression>): boolean {
		const last = whole.body.at(-1) as B.ReturnStatement;
		const value = last.argument ? plain(last.argument) : null;
		if (value?.type === 'ClassExpression') {
			const made = { ...value, type: 'ClassDeclaration', id: id(this.name) };
			whole.body.splice(-1, 1, made as unknown as B.ClassDeclaration, {
				...last,
				argument: id(this.name),
			});
			return true;
		}
		const name = nameOf(value) ?? '';
		const from = given.get(name);
		if (!from) return true;
		if (from.type !== 'FunctionExpression' && from.type !== 'ClassExpression') return false;
		given.delete(name);
		whole.body.unshift(variable('const', name, from));
		return true;
	}

	/** Whether no function inside has a name of a parameter, or the class, for something else. */
	private isOpen(f: Written): boolean {
		const body = f.body as B.BlockStatement;
		const { argument } = body.body.at(-1) as B.ReturnStatement;
		const own = new Set([
			...f.params.map((p) => nameOf(p)),
			argument?.type === 'Identifier' ? argument.name : '',
		]);
		if (own.has(null)) return false;
		const inner = find(f.body, (n): n is B.Function => isFunction(n));
		const shadows = (n: B.Function): B.Node[] => [
			...n.params,
			...find(n.body, (v): v is B.VariableDeclarator => v.type === 'VariableDeclarator').map(
				(v) => v.id,
			),
		];
		return inner.every((n) =>
			shadows(n).every((p) => patternNames(p).every(({ name }) => !own.has(name))),
		);
	}

	private given(f: Written, args: readonly B.Node[]): Map<string, B.Expression> | null {
		const out = new Map<string, B.Expression>();
		for (const [i, p] of f.params.entries()) {
			const a = args[i];
			if (a?.type === 'SpreadElement') return null;
			out.set(nameOf(p) as string, a ? (plain(a) as B.Expression) : id('undefined'));
		}
		return out;
	}

	/** Puts what is given in the place of the parameters; the statements that have to come before. */
	private fill(body: B.BlockStatement, given: Map<string, B.Expression>): B.Statement[] | null {
		// `var props = props || {};`, which is the parameter again.
		body.body = body.body.flatMap(single).flatMap((s): B.Statement[] => {
			const v = s.type === 'VariableDeclaration' ? s.declarations[0] : null;
			if (!v || !given.has(nameOf(v.id) ?? '')) return [s];
			return v.init ? [run(store(v.id as B.Identifier, v.init))] : [];
		});
		settle(body, given, this.isFixed);
		const locals = new Set(namesIn(body.body));
		// `props = props || {};`
		for (const s of [...body.body]) {
			const a = assignmentOf(s);
			const name = nameOf(a?.left) ?? '';
			if (!a || !given.has(name)) continue;
			const made = run(plain(a.right) as B.Expression);
			if (find(made, isNamed).some((n) => locals.has(n.name))) return null;
			replace(made, given);
			given.set(name, made.expression);
			body.body = body.body.filter((x) => x !== s);
			settle(body, given, this.isFixed);
		}
		body.body = body.body.map(copies);
		const before: B.Statement[] = [];
		const by = new Map<string, B.Expression>();
		for (const [name, value] of given) {
			const isUse = (n: B.Node): n is B.Identifier => isNamed(n) && n.name === name;
			const uses = find(body, isUse).length;
			const isWritten = find(
				body,
				(n): n is B.AssignmentExpression => n.type === 'AssignmentExpression',
			).some((n) => nameOf(n.left) === name);
			if (isWritten) return null;
			const isLate = find(body, isUse, (n) => !isFunction(n)).length !== uses;
			// (What a method uses later is one object, made before the class.)
			const isHere = isFunction(value) || (!isLate && isPure(value));
			if (this.isFixed(value) || (uses === 1 && isHere) || (!uses && isPure(value)))
				by.set(name, value);
			else {
				const own = this.names.fresh(name);
				before.push(variable('const', own, value));
				by.set(name, id(own));
			}
		}
		replace(body, by);
		body.body = body.body.flatMap(unrolled);
		return before;
	}

	/** Gives the class its name, and what else the function declares a name of its own. */
	private fresh(body: B.Statement[], child: string): B.Statement[] {
		const taken = new Set(find(this.program, isNamed).map((n) => n.name));
		const own = namesIn(body);
		const by = new Map<string, B.Expression>();
		// `var Parent = this;`: another name for the base.
		const left = body.filter((s) => {
			const [v, more] = s.type === 'VariableDeclaration' ? s.declarations : [];
			const [name, of] = [nameOf(v?.id), nameOf(v?.init)];
			if (more || !name || !of || name === child) return true;
			if (this.written.has(name) || this.written.has(of)) return true;
			by.set(name, id(of));
			return false;
		});
		for (const name of own)
			if (name === child) by.set(name, id(this.name));
			else if (taken.has(name) && !by.has(name)) by.set(name, id(this.names.fresh(name)));
		const whole = block(left);
		replace(whole, by);
		return whole.body;
	}

	private finished(body: readonly B.Statement[]): Expanded {
		const inherits: string[] = [];
		let base: string | null = null;
		const above = baseOf(body, this.name);
		const made = defaults(body, this.name).flatMap((s): B.Statement[] => {
			const a = assignmentOf(s);
			if (a && isMember(a.left) && nameOf(a.left.object) === this.name) {
				if (memberName(a.left) === '__super__') {
					base = ofPrototype(plain(a.right));
					return base ? [] : [s];
				}
			}
			const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
			if (e?.type !== 'CallExpression' || !isMember(e.callee)) return [s];
			if (!/^(?:assign|extend)$/.test(memberName(e.callee) ?? '')) return [s];
			if (!/^(?:Object|_|\$)$/.test(nameOf(e.callee.object) ?? '')) return [s];
			e.callee = member(id('Object'), 'assign');
			const [to, ...from] = e.arguments.filter((x) => !isMissing(x));
			e.arguments = [to, ...from] as B.CallExpression['arguments'];
			if (nameOf(to) !== this.name) return from.length ? [s] : [];
			// `Object.assign(Child, Parent, { limit: 3 })`: a class has the static members of its base.
			return from.flatMap((x): B.Statement[] => {
				const of = nameOf(x);
				if (of && of === above) {
					inherits.push(of);
					return [];
				}
				if (x.type !== 'ObjectExpression') {
					const own = member(id('Object'), 'assign');
					return [run(call(own, [id(this.name), x]))];
				}
				return x.properties.map((p) => {
					const value =
						p.type === 'ObjectMethod'
							? { ...p, type: 'FunctionExpression', id: null }
							: (p as B.ObjectProperty).value;
					return run(store(member(id(this.name), keyName(p) ?? ''), value as B.Expression));
				});
			});
		});
		return { body: made, base, inherits };
	}
}
