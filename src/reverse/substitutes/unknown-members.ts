// Members of a value of which nothing tells what it is (`any`, what an untyped function gives): an
// object literal is a Dictionary, whose item is `u("a")`, an object of a class has a member `u.a`.
// Where a Dictionary may be there, a procedure of the support module looks when the program runs.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { keyOf } from '../shapes';
import { atom, stringOut, type Out } from '../syntax';

type Member = B.MemberExpression | B.OptionalMemberExpression;

/** At most this many arguments go through `CallMember`. */
const ARGUMENTS = 6;

export class UnknownMembers {
	constructor(private readonly x: ExpressionWriter) {}

	private get support() {
		return this.x.ctx.generated.support;
	}

	/** The object and key of a member that is looked up when the program runs. */
	private lookup(e: B.Node): { object: B.Expression; key: B.Expression } | null {
		if (e.type !== 'MemberExpression' && e.type !== 'OptionalMemberExpression') return null;
		if (!this.x.ctx.handwritten || e.object.type === 'Super') return null;
		const key = e.property;
		if (e.computed ? !this.x.isString(key) : key.type !== 'Identifier') return null;
		const name = keyOf(key, e.computed);
		if (name !== null && !this.x.ctx.program.keys.mayBeKey(name)) return null;
		if (!this.x.types.isUnknown(e.object)) return null;
		return { object: e.object, key: key as B.Expression };
	}

	private key(key: B.Expression, e: Member): string {
		return e.computed ? this.x.text(key) : stringOut((key as B.Identifier).name).text;
	}

	/** `u.a`, `u[name]`. */
	read(e: Member): Out | null {
		const at = this.lookup(e);
		if (!at) return null;
		this.note(e);
		const object = this.x.text(at.object);
		return atom(`${this.support.call('GetMember')}(${object}, ${this.key(at.key, e)})`);
	}

	/** Whether a store into `e` goes through `SetMember`. */
	takes(e: B.Node): e is B.MemberExpression {
		return e.type === 'MemberExpression' && this.lookup(e) !== null;
	}

	/** The statement `u.a = value`. */
	store(e: B.MemberExpression, value: string): string {
		this.note(e);
		const object = this.x.text(e.object);
		const key = this.key(e.property as B.Expression, e);
		return `${this.support.call('SetMember')} ${object}, ${key}, ${value}`;
	}

	/** `u.f(x)`, as a value and as a statement. */
	call(e: B.CallExpression): { value: Out; statement: string } | null {
		const { callee, arguments: args } = e;
		if (callee.type !== 'MemberExpression' || callee.computed) return null;
		if (args.length > ARGUMENTS || args.some((a) => a.type === 'SpreadElement')) return null;
		const at = this.lookup(callee);
		if (!at || !this.mayCall(callee)) return null;
		this.note(callee);
		const list = [
			this.x.text(at.object),
			this.key(at.key, callee),
			...(args.length ? [this.x.calls.args(args, undefined, true)] : []),
		].join(', ');
		const name = this.support.call('CallMember');
		return { value: atom(`${name}(${list})`), statement: `${name} ${list}` };
	}

	/** Whether an object literal may hold a function of that name: else a method is meant. */
	private mayCall(callee: B.MemberExpression): boolean {
		return this.x.ctx.program.keys.isKey((callee.property as B.Identifier).name);
	}

	private note(e: B.Node): void {
		this.x.ctx.substituteOnce(
			e,
			'Nothing says what this value is: its members are looked up by name when the program runs, as items of a Dictionary (an object literal) or members of an object of a class',
		);
	}
}
