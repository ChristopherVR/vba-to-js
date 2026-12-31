// What the place of an expression says it is: the annotation of the variable it is given to, the
// parameter it is an argument of, the field of an object literal, the result of the function that
// returns it. A callback without annotations has the types of its parameters from there.
import type * as B from '@babel/types';
import type { ClassInfo } from './class-info';
import type { Binding } from './desugar/steps/bindings';
import { isFunction, rewrite } from './desugar/rewrite';
import { fieldOf, itemOf, keyOf } from './shapes';
import { argumentTypes, heldArray, type VbaType } from './types';

/** What is asked of the types of the program. */
export interface KnownTypes {
	of(e: B.Node | null | undefined): VbaType | null;
	said(n: B.Node): VbaType | null;
	typeOf(t: B.TSType | null | undefined): VbaType | null;
	binding(id: B.Node): Binding | undefined;
	classOf(t: VbaType | null): ClassInfo | null;
}

type Call = B.CallExpression | B.OptionalCallExpression | B.NewExpression;

export class ExpectedTypes {
	private readonly parents = new WeakMap<B.Node, B.Node>();

	constructor(private readonly types: KnownTypes) {}

	/** Learns where everything in `program` stands. */
	read(program: B.Node): void {
		rewrite(program, (n, parent) => {
			if (parent) this.parents.set(n, parent);
			return undefined;
		});
	}

	/** What the place of `e` says of it; null where it says nothing. */
	of(e: B.Node): VbaType | null {
		const p = this.parents.get(e);
		switch (p?.type) {
			case 'CallExpression':
			case 'OptionalCallExpression':
			case 'NewExpression': {
				const at = p.arguments.indexOf(e as B.Expression);
				return at < 0 ? null : this.parameter(p, at);
			}
			case 'VariableDeclarator':
				return p.init === e ? this.types.said(p.id) : null;
			case 'ClassProperty':
				return p.value === e ? this.types.said(p) : null;
			case 'AssignmentPattern':
				return p.right === e ? (this.types.said(p.left) ?? this.of(p)) : null;
			case 'AssignmentExpression':
				return p.right === e && p.operator === '=' ? this.types.of(p.left) : null;
			case 'ReturnStatement': {
				let fn = this.parents.get(p);
				while (fn && !isFunction(fn)) fn = this.parents.get(fn);
				return fn ? this.result(fn) : null;
			}
			case 'ArrowFunctionExpression':
				return p.body === e ? this.result(p) : null;
			case 'ObjectProperty': {
				const object = p.value === e ? this.parents.get(p) : null;
				const t = object ? this.of(object) : null;
				return t && (fieldOf(t, keyOf(p.key, p.computed))?.type ?? null);
			}
			case 'ArrayExpression': {
				const value = p.elements.indexOf(e as B.Expression);
				const t = this.of(p);
				return t?.list ? itemOf(t, { type: 'NumericLiteral', value } as B.NumericLiteral) : null;
			}
			case 'TSAsExpression':
			case 'TSSatisfiesExpression':
				return this.types.typeOf(p.typeAnnotation);
			case 'ConditionalExpression':
				return p.test === e ? null : this.of(p);
			case 'LogicalExpression':
			case 'ParenthesizedExpression':
			case 'TSNonNullExpression':
				return this.of(p);
			default:
				return null;
		}
	}

	/** What a function should give. */
	private result(fn: B.Function): VbaType | null {
		const t = fn.returnType;
		const said = t?.type === 'TSTypeAnnotation' ? this.types.typeOf(t.typeAnnotation) : null;
		return said ? heldArray(said) : (this.of(fn)?.returns?.() ?? null);
	}

	/** The type of the parameter an argument goes to. */
	private parameter(e: Call, at: number): VbaType | null {
		const { callee } = e;
		if (e.type === 'NewExpression')
			return this.types.classOf(this.types.of(e))?.constructs?.(at) ?? null;
		if (callee.type === 'Identifier') {
			const b = this.types.binding(callee);
			if (b?.kind === 'function')
				return argumentTypes((b.node as B.Function).params, (t) => this.types.typeOf(t))(at);
		} else if (callee.type === 'MemberExpression' || callee.type === 'OptionalMemberExpression') {
			const name = keyOf(callee.property, callee.computed)?.toLowerCase() ?? '';
			const member = this.types.classOf(this.types.of(callee.object))?.members.get(name);
			if (member?.takes) return member.takes(at);
		}
		return this.types.of(callee)?.takes?.(at) ?? null;
	}
}
