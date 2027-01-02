// Members of a value of which nothing tells what it is (`any`, what an untyped function gives): an
// object literal is a Dictionary, whose item is `u("a")`, an object of a class has a member `u.a`.
// Where a Dictionary may be there, a procedure of the support module looks when the program runs.
import type * as B from '@babel/types';
import type { ClassOrigin } from '../desugar/class-origin';
import type { ExpressionWriter } from '../expressions';
import { plain } from '../array-changes';
import { keyOf } from '../shapes';
import { atom, stringOut, type Out } from '../syntax';
import { provideAsked, provideMethods } from './asked-methods';

type Member = B.MemberExpression | B.OptionalMemberExpression;

/** At most this many arguments go through `CallMember`. */
const ARGUMENTS = 6;

/** Methods that a Map, a Set or an array has where nothing says what the value is. */
const COLLECTION: ReadonlySet<string> = new Set([
	...['has', 'get', 'set', 'add', 'delete', 'clear', 'keys', 'values', 'entries', 'forEach'],
]);

/** What every function has. */
const FUNCTION: ReadonlySet<string> = new Set([
	...['apply', 'bind', 'call', 'constructor', 'length', 'name', 'prototype', 'toString'],
]);

export class UnknownMembers {
	constructor(private readonly x: ExpressionWriter) {}

	private get support() {
		return this.x.ctx.generated.support;
	}

	/** The object and key of a member that is looked up when the program runs. */
	private lookup(e: B.Node, isCall = false): { object: B.Expression; key: B.Expression } | null {
		if (e.type !== 'MemberExpression' && e.type !== 'OptionalMemberExpression') return null;
		if (!this.x.ctx.handwritten || e.object.type === 'Super') return null;
		const key = e.property;
		if (e.computed ? !this.isName(e.object, key) : key.type !== 'Identifier') return null;
		const name = keyOf(key, e.computed);
		if (this.isFunctionField(e.object, name)) return { object: e.object, key: key as B.Expression };
		if (e.computed && this.isKeyed(e.object)) return { object: e.object, key: key as B.Expression };
		if (name !== null && this.isOther(e.object, name))
			return { object: e.object, key: key as B.Expression };
		const isLength = name === 'length' && this.isMember(name);
		const isKnown = name === 'size' || isLength || (name !== null && COLLECTION.has(name));
		const { program } = this.x.ctx;
		const mayBe = (n: string): boolean =>
			program.keys.mayBeKey(n, e.object) ||
			program.errorDetails.has(n) ||
			this.isHeld(n) ||
			(this.support.hasOthers && !this.isMethod(n)) ||
			(isCall && this.isOpen(n));
		if (name !== null && !isKnown && !mayBe(name)) return null;
		if (!this.x.types.isUnknown(e.object)) return null;
		return { object: e.object, key: key as B.Expression };
	}

	/** Whether an object of a class can only have a member among those its class does not have. */
	private isOther(from: B.Expression, name: string): boolean {
		if (!this.support.hasOthers) return false;
		const cls = this.classOf(from);
		const d = cls && this.x.ctx.program.classDeclaration(cls.name);
		return !!d && !!(d.body as ClassOrigin).others && !cls.members.has(name.toLowerCase());
	}

	/** Whether an object is one of a class without items, whose `box[name]` is a field. */
	private isKeyed(from: B.Expression): boolean {
		const object = plain(from) as B.Expression;
		return !!this.classOf(object) && !this.x.kindOf(object)?.dict && !this.x.kindOf(object)?.list;
	}

	/** Whether a key is a text, or may be one where the object has no items. */
	private isName(from: B.Expression, key: B.Node): boolean {
		if (this.x.isString(key)) return true;
		const t = this.x.kindOf(key);
		return (!t || (t.name === 'Variant' && !t.list && !t.array)) && this.isKeyed(from);
	}

	private classOf(object: B.Expression) {
		return object.type === 'ThisExpression' ? this.x.ctx.info.cls : this.x.classOf(object);
	}

	/** `c.count` of a function with properties of its own. */
	private isFunctionField(object: B.Expression, name: string | null): boolean {
		if (name === null || FUNCTION.has(name) || !this.x.kindOf(object)?.callable) return false;
		this.support.call('FunctionFields');
		return true;
	}

	private key(key: B.Expression, e: Member): string {
		return e.computed ? this.x.text(key) : stringOut((key as B.Identifier).name).text;
	}

	/** `u.a`, `u[name]`. */
	read(e: Member): Out | null {
		const at = this.lookup(e);
		if (!at) return null;
		this.note(e);
		const name = e.computed ? null : (at.key as B.Identifier).name;
		// (A method that is read is not called.)
		if (name !== null && !this.isMethod(name)) this.support.named.read(name);
		const object = this.x.text(at.object);
		if (name !== null && this.isMethod(name)) {
			provideAsked(this.x);
			provideMethods(this.x);
			return atom(`${this.support.call('MethodOf')}(${object}, ${this.key(at.key, e)})`);
		}
		return atom(`${this.support.call('GetMember')}(${object}, ${this.key(at.key, e)})`);
	}

	/** Whether a store into `e` goes through `SetMember`. */
	takes(e: B.Node): e is B.MemberExpression {
		return e.type === 'MemberExpression' && this.lookup(e) !== null;
	}

	/** `u[i] = value`, where `u` may be an array without such an item. */
	put(e: B.MemberExpression, given: B.Expression | string): string | null {
		if (!this.x.types.isUnknown(e.object)) return null;
		const [object, key] = [this.x.text(e.object), this.x.text(e.property as B.Expression)];
		const value = typeof given === 'string' ? given : this.x.text(given);
		return `${this.support.call('SetMember')} ${object}, ${key}, ${value}`;
	}

	/** The statement `u.a = value`. */
	store(e: B.MemberExpression, value: string): string {
		this.note(e);
		const object = this.x.text(e.object);
		const key = this.key(e.property as B.Expression, e);
		if (!e.computed) this.support.named.store((e.property as B.Identifier).name);
		return `${this.support.call('SetMember')} ${object}, ${key}, ${value}`;
	}

	/** `u.f(x)`, as a value and as a statement. */
	call(e: B.CallExpression): { value: Out; statement: string } | null {
		const { callee, arguments: args } = e;
		if (callee.type !== 'MemberExpression' || args.length > ARGUMENTS) return null;
		if (callee.computed) return this.isCalledByName(callee) ? this.callKeyed(e, callee) : null;
		const at = this.lookup(callee, true);
		if (args.some((a) => a.type === 'SpreadElement'))
			return at && this.callAll(e, callee, at.object);
		if (at && (callee.property as B.Identifier).name === 'at' && args.length < 2) {
			const value = atom(
				`${this.support.call(this.x.ctx.program.keys.atReader)}(${this.x.text(at.object)}, ${this.x.calls.args(args, undefined, true) || '0'})`,
			);
			return { value, statement: `Call ${value.text}` };
		}
		if (!at || !this.mayCall(callee)) return null;
		this.note(callee);
		const list = [
			this.x.text(at.object),
			this.key(at.key, callee),
			...(args.length ? [this.x.calls.args(args, undefined, true)] : []),
		].join(', ');
		this.support.named.call((callee.property as B.Identifier).name, args.length);
		const name = this.support.call('CallMember');
		return { value: atom(`${name}(${list})`), statement: `${name} ${list}` };
	}

	/** Whether `u[name]` is a member that is looked up when the program runs. */
	isCalledByName(c: B.MemberExpression): boolean {
		if (!this.x.ctx.handwritten || c.object.type === 'Super') return false;
		if (this.lookup(c)) return true;
		const t = this.x.kindOf(c.property);
		return this.isKeyed(c.object) && (!t || t.name === 'Variant');
	}

	/** `u[name](x)`: a function that an object literal holds, or a method. */
	private callKeyed(
		{ arguments: args }: B.CallExpression,
		callee: B.MemberExpression,
	): { value: Out; statement: string } {
		this.note(callee);
		const isList = args.some((a) => a.type === 'SpreadElement');
		// (Any of them may be meant: a method, or a field that holds a function.)
		for (const m of this.classOf(callee.object)?.members.values() ?? [])
			if (m.kind === 'method' || m.type?.callable)
				for (let n = isList ? 0 : args.length; n <= (isList ? ARGUMENTS : args.length); n++)
					this.support.named.call(m.name, n);
		const elements = args as B.ArrayExpression['elements'];
		const given = isList
			? this.x.text({ type: 'ArrayExpression', elements } as B.ArrayExpression)
			: this.x.calls.args(args, undefined, true);
		const name = this.support.call(isList ? 'CallMemberAll' : 'CallMember');
		const at = `${this.x.text(callee.object)}, ${this.x.text(callee.property as B.Expression)}`;
		const list = given ? `${at}, ${given}` : at;
		return { value: atom(`${name}(${list})`), statement: `${name} ${list}` };
	}

	/** `u.f(...args)`: the arguments as one array. */
	private callAll(
		{ arguments: args }: B.CallExpression,
		callee: B.MemberExpression,
		object: B.Expression,
	): { value: Out; statement: string } | null {
		if (!this.mayCall(callee)) return null;
		this.note(callee);
		const elements = args as B.ArrayExpression['elements'];
		const given = this.x.text({ type: 'ArrayExpression', elements } as B.ArrayExpression);
		for (let n = 0; n <= ARGUMENTS; n++)
			this.support.named.call((callee.property as B.Identifier).name, n);
		const name = this.support.call('CallMemberAll');
		const list = `${this.x.text(object)}, ${this.key(callee.property as B.Expression, callee)}, ${given}`;
		return { value: atom(`${name}(${list})`), statement: `${name} ${list}` };
	}

	/** Whether a class of the program has a member of that name. */
	private isMember(name: string): boolean {
		return [...this.x.ctx.program.classes.values()].some((c) => c.members.has(name.toLowerCase()));
	}

	/** Whether a class of the program has a method of that name. */
	private isMethod(name: string): boolean {
		return [...this.x.ctx.program.classes.values()].some(
			(c) => c.members.get(name.toLowerCase())?.kind === 'method',
		);
	}

	/** Whether a class of the program has a field of that name with a function in it. */
	private isHeld(name: string): boolean {
		return this.support.named.functionFields(name).length > 0;
	}

	/** Whether a class has a field of that name of which nothing tells what it holds. */
	private isOpen(name: string): boolean {
		return this.support.named.openFields(name).length > 0;
	}

	/** Whether an object literal may hold a function of that name: else a method is meant. */
	private mayCall(callee: B.MemberExpression): boolean {
		const { name } = callee.property as B.Identifier;
		if (this.x.kindOf(callee.object)?.callable) return true;
		if (COLLECTION.has(name) || this.isHeld(name) || this.isOpen(name)) return true;
		// (Where nothing has such a member, the call fails when the program runs, as in TypeScript.)
		return this.x.ctx.program.keys.isKey(name) || !this.isMember(name);
	}

	/** What a loop or a spread walks of `e`, written as `text`: a Map gives its entries. */
	walked(e: B.Expression, text: string): string {
		return this.x.types.isUnknown(e) ? `${this.support.call('Walked')}(${text})` : text;
	}

	/** The values that `forEach` walks of `e`. */
	values(e: B.Expression): string {
		return `${this.support.call('ValuesOf')}(${this.x.text(e)})`;
	}

	/** The keys that go with them. */
	places(e: B.Expression): string {
		return `${this.support.call('PlacesOf')}(${this.x.text(e)})`;
	}

	private note(e: B.Node): void {
		this.x.ctx.substituteOnce(
			e,
			'Nothing says what this value is: its members are looked up by name when the program runs, as items of a Dictionary (an object literal) or members of an object of a class',
		);
	}
}
