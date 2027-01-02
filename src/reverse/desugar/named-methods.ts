// `steps[name]` of an object of a class, or of one with methods: only the running program knows the
// name, and VBA would call the method where it is read. TsSupport asks the class of the object and
// gives a function value, or calls it (substitutes/asked-methods.ts).
import type * as B from '@babel/types';
import { isSame, isTest, isValue } from './expression-places';
import { isMember, memberName, type Access, type Methods } from './methods';
import { text } from './constant-folding';
import { textOf } from '../loose-items';
import { find } from './rewrite';
import { support } from './support-call';

/** What the running program tells of a member that may be a method. */
export const asks = (procedure: string, e: Access): B.Expression =>
	support(procedure, [e.object, e.computed ? e.property : text(memberName(e) as string)]);

/** Whether a value is tested and not given on. */
export const isOnlyTest = (parent: B.Node): boolean =>
	parent.type !== 'LogicalExpression' || parent.operator === '&&';

const called = (e: Access, args: readonly B.Expression[]): B.Expression =>
	support('CallNamed', [
		e.object,
		e.property,
		{ type: 'ArrayExpression', elements: [...args] } as B.ArrayExpression,
	]);

export class NamedMethods {
	constructor(private readonly methods: Methods) {}

	/** What is read of an object by a name: in a test, or as a value that may be a method. */
	read(e: Access, parent: B.Node, key: string): B.Expression | null {
		if (!this.methods.isFoundByName(e)) {
			const isAny = this.methods.asksForFunctions && this.methods.isUnknown(e);
			// (`typeof o[k] === 'object' ? copy(o[k]) : o[k]`)
			const isTold =
				parent.type === 'ConditionalExpression' &&
				find(parent.test, (n): n is B.Node => textOf(n) === textOf(e)).length > 0;
			return isAny && !isTold && isValue(parent, key) && !this.methods.isPlace(e.property)
				? asks('MethodOf', e)
				: null;
		}
		if (isTest(parent, key) && isOnlyTest(parent)) return asks('IsThere', e);
		return isValue(parent, key) && this.isCalled(e, parent, key) ? asks('MethodOf', e) : null;
	}

	/** `o[name](...args)` */
	call(e: Access, args: readonly B.Expression[]): B.Expression {
		return this.methods.holdsFunctions(e) ||
			args.some((a) => a.type === ('SpreadElement' as string))
			? called(e, args)
			: support('CallMember', [e.object, e.property, ...args]);
	}

	/** `this[name].call(this, x)` and `this[name].bind(this)` */
	borrowed(f: Access, how: string, to: B.Expression, rest: B.Expression[]): B.Expression | null {
		if (!(this.methods.isFoundByName(f) || this.methods.isUnknown(f)) || !isSame(f.object, to))
			return null;
		if (how === 'call') return called(f, rest);
		return how === 'bind' && !rest.length ? asks('MethodOf', f) : null;
	}

	/** Whether what a variable is given here, or what a function gives back, may be a method. */
	private isCalled(of: Access, parent: B.Node, key: string): boolean {
		if (parent.type !== 'VariableDeclarator' || key !== 'init') return key === 'argument';
		const uses = this.methods.binding(parent.id)?.uses ?? [];
		return uses.some(({ parent: p, id: at }) => {
			if (p.type === 'CallExpression' || p.type === 'OptionalCallExpression') return true;
			if (p.type === 'UnaryExpression' && p.operator === 'typeof') return true;
			if (isMember(p)) return p.object === at && /^(?:call|apply|bind)$/.test(memberName(p) ?? '');
			// `const f = steps[name]; return f ? steps[name](x) : 0;`
			return (
				this.methods.holdsFunctions(of) &&
				['test', 'left', 'argument'].some(
					(k) => (p as unknown as Record<string, unknown>)[k] === at && isTest(p, k),
				)
			);
		});
	}
}
