// A method that is not called where it is named: `bus.on(this.tick.bind(this))`, `const { add } = box`,
// `list.map(box.add)`. VBA calls a method on its object and has no value for it, so the value is a
// function that calls the method: `(by?: number) => box.add(by)`. `add.call(box, 2)` is the call.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { boundMethods } from './bound-methods';
import { boundTo, calledOn } from './loose-this';
import type { Project } from './files';
import { HeldFunctions } from './held-functions';
import { MethodPatterns } from './method-patterns';
import { isMember, memberName, Methods, type Access, type Method } from './methods';
import { replacedMethods } from './replaced-methods';
import {
	block,
	call,
	copyOf,
	find,
	giveBack,
	id,
	ifThere,
	isFunction,
	member,
	rewrite,
	variable,
} from './rewrite';
import { Signature, type Signed } from './signatures';
import { support } from './support-call';

/** The same object by the same names. */
function isSame(a: B.Node, b: B.Node): boolean {
	if (a.type !== b.type) return false;
	if (a.type === 'Identifier') return a.name === (b as B.Identifier).name;
	if (a.type === 'ThisExpression') return true;
	return (
		isMember(a) &&
		isMember(b) &&
		memberName(a) !== null &&
		memberName(a) === memberName(b) &&
		isSame(a.object, b.object)
	);
}

const isNothing = (e: B.Node | undefined): boolean =>
	!e || e.type === 'NullLiteral' || (e.type === 'Identifier' && e.name === 'undefined');

class MethodValues {
	constructor(
		private readonly project: Project,
		private readonly methods: Methods,
		/** The fields that hold a bound method, by the method. */
		private readonly bound: ReadonlyMap<B.Node, string>,
		/** The functions that take their `this` from the call. */
		private readonly loose: ReadonlySet<B.Node>,
		/** What fields hold that get another function later: reading one gives the function itself. */
		private readonly fields: ReadonlySet<B.Node>,
	) {
		this.patterns = new MethodPatterns(project, methods);
		this.held = new HeldFunctions(project, methods, loose);
	}

	apply(): void {
		for (const file of this.project.files) {
			const { program } = file;
			for (const f of find(program, isFunction)) this.patterns.parameters(f);
			this.refused.clear();
			rewrite(program, (n, parent, key) => {
				if (n.type === 'VariableDeclaration') return this.patterns.declaration(n);
				if (n.type === 'CallExpression' || n.type === 'OptionalCallExpression')
					return this.borrowed(n) ?? undefined;
				if (n.type === 'UnaryExpression' && n.operator === 'typeof') {
					const of = n.argument;
					if (isMember(of) && this.methods.mayHave(of)) return asks('TypeOfMember', of);
					const found = isMember(of) ? this.methods.of(of) : null;
					// (`typeof log.close === 'function'` has a form of its own: optional-members.ts.)
					if (!found || (found.optional && parent?.type === 'BinaryExpression')) return undefined;
					const says = text('function');
					return found.optional ? ifThere(of as B.Expression, says, text('undefined')) : says;
				}
				if (isMember(n) && parent && isValue(parent, key)) return this.value(n) ?? undefined;
				if (isMember(n) && parent && isTest(parent, key) && this.methods.mayHave(n))
					// (`x.hooks || []` gives what is there.)
					return isOnlyTest(parent) ? asks('IsThere', n) : undefined;
				// `if (shape.draw)`: the method is there.
				if (isMember(n) && parent && isTest(parent, key) && this.methods.of(n)?.optional === false)
					return { type: 'BooleanLiteral', value: true } as B.BooleanLiteral;
				return undefined;
			});
			for (const n of this.refused)
				this.project.refuse(
					file,
					n,
					'VBA calls the method that the object has: another one of a class above it needs a name of its own',
				);
		}
	}

	private readonly refused = new Set<B.Node>();
	private readonly patterns: MethodPatterns;
	private readonly held: HeldFunctions;

	/** A function that calls the method of an object. */
	private value(e: Access, given: B.Expression[] = []): B.Expression | null {
		const found = this.methods.of(e);
		if (!found || this.methods.prototype(e.object) || e.object.type === 'Super') return null;
		if (this.fields.has(found.m)) return null;
		if (found.optional) {
			// (The object is named twice here, so it has to be one that a name holds.)
			const test = this.methods.isSteady(e.object) ? copyOf(e as B.Expression) : null;
			if (!test) return null;
			Object.assign(e, { type: 'MemberExpression', optional: false });
			const made = new Signature(this.project, found.m, found.own).forward(
				e as B.Expression,
				given,
			);
			return ifThere(test, made, id('undefined'));
		}
		const field = given.length ? undefined : this.bound.get(found.m);
		if (field) return member(e.object as B.Expression, field);
		const { m, own } = found;
		const kept: B.Statement[] = [];
		// What is asked for once in TypeScript: the object, and the arguments given ahead.
		const once = (x: B.Expression, name: string): B.Expression => {
			if (this.methods.isSteady(x)) return x;
			const local = this.project.names.fresh(name);
			kept.push(variable('const', local, x));
			return id(local);
		};
		e.object = once(e.object as B.Expression, 'owner');
		const first = given.map((x) => once(x, 'given'));
		const made = new Signature(this.project, m, own).forward(e as B.Expression, first);
		return kept.length ? enclosed(kept, made) : made;
	}

	/** `f.bind(o, a)`, `f.call(o, a)` and `f.apply(o, list)`. */
	private borrowed(n: B.CallExpression | B.OptionalCallExpression): B.Expression | null {
		const c = n.callee;
		if (isMember(c) && this.methods.isFoundByName(c))
			return support('CallMember', [c.object, c.property, ...n.arguments]);
		if (isMember(c) && this.held.isHeld(c)) return this.onHolder(c, n.arguments as B.Expression[]);
		const how = isMember(c) ? memberName(c) : null;
		// (A class can have a method `call` of its own.)
		if (!isMember(c) || how === null || !/^(?:bind|call|apply)$/.test(how)) return null;
		if (this.methods.isReflect(c.object)) {
			// `Reflect.apply(p.sum, p, [])` of a method.
			const [of, ...given] = n.arguments as B.Expression[];
			if (!isMember(of) || !this.methods.of(of)) return null;
			return this.borrowed({ ...n, callee: member(of as B.Expression, how), arguments: given });
		}
		if (this.methods.isOwn(c, how)) return null;
		const f = plain(c.object) as B.Expression;
		const [to, ...rest] = n.arguments as B.Expression[];
		if (
			[to, ...rest].some(
				(a) => (a as B.Node | undefined)?.type === 'SpreadElement' && how === 'bind',
			)
		)
			return null;
		const list = rest[0];
		const args = (
			how !== 'apply' || !list
				? rest
				: list.type === 'ArrayExpression'
					? list.elements
					: [{ type: 'SpreadElement', argument: list }]
		) as B.Expression[];
		const found = isMember(f) ? this.methods.of(f) : null;
		if (!isMember(f) || !found) return this.free(f, how, to, args, found);
		const on = this.receiver(f, to);
		if (!on) {
			if (this.methods.prototype(f.object)) this.refused.add(n);
			return null;
		}
		f.object = on;
		return how === 'bind'
			? this.value(f, args)
			: ({ ...n, callee: f, arguments: args } as B.Expression);
	}

	/** The object a method is called on with `to` as its `this`. */
	private receiver(f: Access, to: B.Expression | undefined): B.Expression | null {
		const own = this.methods.prototype(f.object);
		if (!own && (isNothing(to) || isSame(f.object, to as B.Node))) return f.object as B.Expression;
		if (!to || isNothing(to)) return null;
		// The method of another object: that of `to`, if it is the same one.
		const other = this.methods.of({ ...f, object: to } as Access);
		const mine = this.methods.of(f);
		// (One that never asks for its `this` is the same whatever it is called on.)
		const isIdle = find(to, (n): n is B.Node => /^(?:Call|New|Assignment)Expression$/.test(n.type));
		if (!own && mine && !usesThis(mine.m) && !isIdle.length) return f.object as B.Expression;
		const { receivers } = this.methods;
		const isOverridden =
			!!own &&
			receivers.holders.some((h) => {
				const found = h !== own && receivers.declaring(h, memberName(f) ?? '');
				return found && found.own !== own && receivers.extendsFrom(h, own);
			});
		return other && mine && other.m === mine.m && !isOverridden ? to : null;
	}

	/** A function without a `this` of its own, for which the object says nothing. */
	private free(
		f: B.Expression,
		how: string,
		to: B.Expression | undefined,
		args: B.Expression[],
		found: Method | null,
	): B.Expression | null {
		// (What a decorator is given is a method, which the decorators' pass calls on its object.)
		const on = this.methods.receivers.of(f);
		if (this.hasDecorators() || (on && on !== 'other')) return null;
		if (f.type === 'Identifier' && !this.methods.binding(f)) return null;
		const signed = found ? null : this.methods.signatureOf(f);
		if (
			!found &&
			this.loose.size &&
			!isNothing(to) &&
			(!signed || this.loose.has(signed as B.Node))
		)
			return this.onObject(f, how, to as B.Expression, args, signed);
		if (signed ? usesThis(signed) : found || how === 'bind') return null;
		if (how !== 'bind' || !signed) return call(f, args);
		if (!args.length) return f;
		const kept: B.Statement[] = [];
		const given = args.map((x) => {
			if (this.methods.isSteady(x)) return x;
			const local = this.project.names.fresh('given');
			kept.push(variable('const', local, x));
			return id(local);
		});
		const made = new Signature(this.project, signed).forward(f, given);
		return kept.length ? enclosed(kept, made) : made;
	}

	/** A call of a function that takes what it is handed as its `this` (loose-this.ts). */
	private onObject(
		f: B.Expression,
		how: string,
		to: B.Expression,
		args: B.Expression[],
		signed: Signed | null,
	): B.Expression {
		if (how !== 'bind') return calledOn(f, to, args);
		const kept: B.Statement[] = [];
		const [on, self, ...given] = [f, to, ...args].map((x) => {
			if (this.methods.isSteady(x)) return x;
			const local = this.project.names.fresh('given');
			kept.push(variable('const', local, x));
			return id(local);
		}) as [B.Expression, B.Expression, ...B.Expression[]];
		const made = boundTo(this.project, signed, on, self, given);
		return kept.length ? enclosed(kept, made) : made;
	}

	/** `o.greet()` of a function that an object holds, on the object. */
	private onHolder(c: Access, args: B.Expression[]): B.Expression {
		const isName = (e: B.Node): boolean =>
			/^(?:Identifier|ThisExpression)$/.test(e.type) ||
			(e.type === 'MemberExpression' && !e.computed && isName(e.object));
		const object = c.object as B.Expression;
		if (isName(object)) return calledOn(c as B.Expression, copyOf(object), args);
		const local = this.project.names.fresh('owner');
		const f = member(id(local), memberName(c) as string);
		return enclosed([variable('const', local, object)], calledOn(f, id(local), args));
	}

	private decorated: boolean | null = null;

	private hasDecorators(): boolean {
		const isOne = (n: B.Node): n is B.Decorator => n.type === 'Decorator';
		return (this.decorated ??= this.project.files.some(
			({ program }) => find(program, isOne).length > 0,
		));
	}
}

const usesThis = (f: B.Node): boolean =>
	f.type !== 'ArrowFunctionExpression' &&
	find(f, (n): n is B.ThisExpression => n.type === 'ThisExpression').length > 0;

const text = (value: string): B.StringLiteral =>
	({ type: 'StringLiteral', value }) as B.StringLiteral;

/** `(() => { const owner = ...; return f; })()`. */
const enclosed = (kept: B.Statement[], f: B.Expression): B.Expression =>
	call({
		type: 'ArrowFunctionExpression',
		params: [],
		body: block([...kept, giveBack(f)]),
		expression: false,
		async: false,
	} as unknown as B.Expression);

/** What the running program tells of a member that may be a method. */
const asks = (procedure: string, e: Access): B.Expression =>
	support(procedure, [e.object, text(memberName(e) as string)]);

/** Whether a value is tested and not given on. */
const isOnlyTest = (parent: B.Node): boolean =>
	parent.type !== 'LogicalExpression' || parent.operator === '&&';

/** Whether only the truth of a value is asked for. */
const isTest = (parent: B.Node, key: string): boolean =>
	key === 'test' ||
	(parent.type === 'UnaryExpression' && parent.operator === '!') ||
	(parent.type === 'LogicalExpression' && key === 'left' && parent.operator !== '??');

/** Whether a member is read for the function it is: not called, stored into or asked about. */
function isValue(parent: B.Node, key: string): boolean {
	switch (parent.type) {
		case 'CallExpression':
		case 'OptionalCallExpression':
		case 'NewExpression':
			return key === 'arguments';
		case 'AssignmentExpression':
			return key === 'right';
		case 'MemberExpression':
		case 'OptionalMemberExpression':
		case 'UnaryExpression':
		case 'UpdateExpression':
		case 'BinaryExpression':
		case 'IfStatement':
		case 'TaggedTemplateExpression':
			return false;
		case 'ParenthesizedExpression':
		case 'TSNonNullExpression':
			return false;
		case 'LogicalExpression':
		case 'ConditionalExpression':
			return !(key === 'left' || key === 'test');
		case 'ForOfStatement':
		case 'ForInStatement':
			return key === 'right';
		default:
			return !/Pattern$|^RestElement$/.test(parent.type) || key === 'right';
	}
}

/** Writes methods that are used as values as functions. */
export function methodValues(project: Project, loose: ReadonlySet<B.Node>): void {
	const fields = replacedMethods(project);
	const bound = boundMethods(project);
	new MethodValues(project, new Methods(project), bound, loose, fields).apply();
}
