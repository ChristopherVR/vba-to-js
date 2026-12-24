// The function a decorator gives back, as a method of the class. It calls what it replaces with
// `target.call(this, ...args)`, which is a call of the member under its new name, and its rest
// parameter becomes the parameters of the member, as VBA fixes how many a procedure has.
import type * as B from '@babel/types';
import type { NameAllocator } from '../names-alloc';
import { patternIds } from '../substitutes/scopes';
import { annotationOf } from './annotations';
import { NoForm, type Specialised } from './decorator-function';
import {
	bindsThis,
	block,
	call,
	copyOf,
	find,
	giveBack,
	id,
	member,
	rewrite,
	self,
	store,
	typed,
	variable,
} from './rewrite';

type Fn = B.FunctionExpression | B.ArrowFunctionExpression | B.FunctionDeclaration | B.ObjectMethod;
type Param = B.ClassMethod['params'][number];

/** What the replacement calls: the member that was decorated. */
export interface Original {
	/** What stands for it; `part` is `get` or `set` for an accessor, else nothing. */
	readonly of: (part: string) => OriginalPart;
	readonly params: readonly Param[];
	readonly returns: B.TSType | null;
}

export interface OriginalPart {
	readonly name: string;
	/** A method, or the variable behind an accessor. */
	readonly as: 'method' | 'variable';
	/** Whether it gives nothing back: VBA has no value for a call of a Sub. */
	readonly isVoid: boolean;
}

/** Whether the code gives no value back. */
export const givesNothing = (m: B.ClassMethod): boolean => {
	const t = annotationOf(
		m.returnType ? ({ typeAnnotation: m.returnType } as unknown as B.Node) : null,
	);
	if (t) return t.type === 'TSVoidKeyword' || t.type === 'TSNeverKeyword';
	return !find(
		m.body,
		(n): n is B.ReturnStatement => n.type === 'ReturnStatement' && !!n.argument,
		(n) => !bindsThis(n) && n.type !== 'ArrowFunctionExpression',
	).length;
};

export class Replacement {
	/** Set when another object than `this` is given: the original has to be Public then. */
	callsOthers = false;

	constructor(
		private readonly names: NameAllocator,
		private readonly from: Specialised,
		private readonly fn: Fn,
		private readonly original: Original,
		private readonly at: B.Decorator,
	) {}

	/** The parameters and the body of the member. */
	write(): { params: Param[]; body: B.BlockStatement; returnType: B.TSTypeAnnotation | null } {
		const { fn, original } = this;
		if (fn.generator) throw new NoForm(this.at, 'it gives back a generator: give back a function');
		if (fn.type === 'ArrowFunctionExpression' && usesThis(fn.body))
			throw new NoForm(this.at, 'it gives back an arrow function that uses this: use function');
		const own = fn.params.filter((p) => !(p.type === 'Identifier' && p.name === 'this'));
		const last = own.at(-1);
		const rest =
			last?.type === 'RestElement' && last.argument.type === 'Identifier' ? last.argument : null;
		if (last?.type === 'RestElement' && !rest)
			throw new NoForm(this.at, 'its rest parameter is taken apart: name it');
		const named = (rest ? own.slice(0, -1) : own) as Param[];
		const used = new Set(
			find(fn.body, (n): n is B.Identifier => n.type === 'Identifier').map((n) => n.name),
		);
		for (const p of named) for (const i of patternIds(p)) used.add(i.name);
		// Parameters of the original that the function does not name.
		const more = original.params.slice(named.length).map((p) => this.parameter(p, used));
		const params = [
			...named.map((p, i) => this.typed(p, original.params[i])),
			...more.map((m) => m.param),
		];
		const items = more.map((m) => m.passed);
		const body: B.BlockStatement =
			fn.body.type === 'BlockStatement' ? fn.body : block([giveBack(fn.body)]);
		let hasArgs = false;
		const isRest = (n: B.Node): boolean => rest !== null && this.from.refersTo(n) === rest;
		let isVoid = false;
		rewrite(body, (n, parent) => {
			const made = this.call(n, isRest, items);
			if (made) {
				isVoid ||= made.isVoid;
				return made.isVoid && parent?.type !== 'ExpressionStatement'
					? ({
							type: 'SequenceExpression',
							expressions: [made.call, id('undefined')],
						} as B.SequenceExpression)
					: made.call;
			}
			if (isRest(n)) hasArgs = true;
			if (this.from.isTarget(n) || this.from.targetPart(n) !== null)
				throw new NoForm(
					this.at,
					'it uses what it decorates as a value: call it with call or apply, and this',
				);
			return undefined;
		});
		if (hasArgs && rest) {
			if (
				original.params.some((p) => p.type === 'AssignmentPattern' || (p as B.Identifier).optional)
			)
				throw new NoForm(
					this.at,
					`it reads ${rest.name}, and the member it is on has optional parameters, so how many it was given is not known in VBA: name the parameters`,
				);
			const list = { type: 'ArrayExpression', elements: items } as unknown as B.ArrayExpression;
			body.body.unshift(variable('const', rest.name, list, annotationOf(rest)));
		}
		const says = annotationOf(
			fn.returnType ? ({ typeAnnotation: fn.returnType } as unknown as B.Node) : null,
		);
		const isPlain =
			!says || ['TSAnyKeyword', 'TSUnknownKeyword', 'TSTypeReference'].includes(says.type);
		const t = isPlain ? (original.returns ?? says) : says;
		const isSub = isVoid && t?.type === 'TSVoidKeyword' && returnsValue(body);
		return { params, body, returnType: t && !isSub ? typed(copyOf(t)) : null };
	}

	/** A parameter as the original has it, and what is passed on for it. */
	private parameter(
		p: Param,
		used: Set<string>,
	): { param: Param; passed: B.Expression | B.SpreadElement } {
		const copy = copyOf(p);
		const inner = copy.type === 'AssignmentPattern' ? copy.left : copy;
		if (inner.type === 'RestElement' && inner.argument.type === 'Identifier') {
			inner.argument.name = this.free(inner.argument.name, used);
			return {
				param: copy,
				passed: { type: 'SpreadElement', argument: id(inner.argument.name) } as B.SpreadElement,
			};
		}
		if (inner.type === 'Identifier') {
			inner.name = this.free(inner.name, used);
			return { param: copy, passed: id(inner.name) };
		}
		// A pattern is taken apart by the original.
		const name = this.names.fresh('part');
		const t = annotationOf(inner);
		const whole = { ...id(name), ...(t && { typeAnnotation: typed(copyOf(t)) }) } as B.Identifier;
		return {
			param: copy.type === 'AssignmentPattern' ? { ...copy, left: whole } : whole,
			passed: id(name),
		};
	}

	private free(name: string, used: Set<string>): string {
		const own = used.has(name) ? this.names.fresh(name) : name;
		used.add(own);
		return own;
	}

	/** A parameter the function names, with the type the original gives it. */
	private typed(p: Param, from: Param | undefined): Param {
		const own = p.type === 'AssignmentPattern' ? p.left : p;
		const other = from?.type === 'AssignmentPattern' ? from.left : from;
		const t = annotationOf(own);
		const known = annotationOf(other);
		if (own.type === 'Identifier' && known && (!t || /^TS(?:Any|Unknown|TypeRef)/.test(t.type)))
			own.typeAnnotation = typed(copyOf(known));
		if (own.type === 'Identifier' && other?.type === 'Identifier' && other.optional)
			own.optional = true;
		return p;
	}

	/** `target.call(this, a)`, `target.apply(this, args)`, or null for anything else. */
	private call(
		n: B.Node,
		isRest: (n: B.Node) => boolean,
		items: readonly (B.Expression | B.SpreadElement)[],
	): { call: B.Expression; isVoid: boolean } | null {
		if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return null;
		const { object, property } = n.callee;
		if (property.type !== 'Identifier' || !['call', 'apply'].includes(property.name)) return null;
		const part = this.partOf(object);
		if (part === null) return null;
		const [on, ...given] = n.arguments;
		let args = given;
		if (property.name === 'apply') {
			const [list] = given;
			if (list?.type === 'ArrayExpression') args = list.elements as B.CallExpression['arguments'];
			else if (list) args = [{ type: 'SpreadElement', argument: list } as B.SpreadElement];
		}
		if (!on || on.type === 'SpreadElement' || on.type === 'NullLiteral')
			throw new NoForm(this.at, 'it calls what it decorates without this: use target.call(this)');
		if (on.type !== 'ThisExpression') this.callsOthers = true;
		const passed = args.flatMap((a) =>
			a.type === 'SpreadElement' && isRest(a.argument) ? copyOf([...items]) : [a],
		);
		const { name, as, isVoid } = this.original.of(part);
		const owner = member(on.type === 'ThisExpression' ? self() : (on as B.Expression), name);
		if (as === 'method') return { call: call(owner, passed), isVoid };
		return { call: part === 'set' ? store(owner, passed[0] as B.Expression) : owner, isVoid };
	}

	/** `target`, `target.get` or the `get` of `{ get, set }`. */
	private partOf(n: B.Node): string | null {
		if (this.from.isTarget(n)) return '';
		if (n.type === 'MemberExpression' && this.from.isTarget(n.object) && !n.computed)
			return n.property.type === 'Identifier' ? n.property.name : null;
		return this.from.targetPart(n);
	}
}

export const usesThis = (root: B.Node): boolean =>
	find(
		root,
		(n): n is B.ThisExpression => n.type === 'ThisExpression',
		(n) => !bindsThis(n),
	).length > 0;

const returnsValue = (body: B.Node): boolean =>
	find(
		body,
		(n): n is B.ReturnStatement => n.type === 'ReturnStatement' && !!n.argument,
		(n) => !bindsThis(n) && n.type !== 'ArrowFunctionExpression',
	).length > 0;
