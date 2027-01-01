// What a method takes and gives, for the passes that write a function in its place: the parameters
// of `(by?: number) => box.add(by)`, and the type of a field that holds such a function.
import type * as B from '@babel/types';
import { ANY, annotationOf, valueType } from './annotations';
import type { Project } from './files';
import { block, call, copyOf, find, id, isFunction, run, typed } from './rewrite';

/** A method, or something else that has parameters: a function, a function type. */
export type Signed =
	| B.Function
	| B.TSDeclareMethod
	| B.TSMethodSignature
	| B.TSFunctionType
	| B.TSCallSignatureDeclaration;

const paramsOf = (m: Signed): readonly B.Node[] =>
	'parameters' in m ? m.parameters : (m.params as B.Node[]);

/** The names of type parameters, which mean nothing outside the class or method that has them. */
export const typeNames = (n: B.Node | null | undefined): string[] => {
	const own = (n as { typeParameters?: B.Node | null } | null | undefined)?.typeParameters;
	return own?.type === 'TSTypeParameterDeclaration'
		? own.params.map((p) => (typeof p.name === 'string' ? p.name : (p.name as B.Identifier).name))
		: [];
};

export class Signature {
	private readonly generic: ReadonlySet<string>;

	constructor(
		private readonly project: Project,
		private readonly m: Signed,
		/** The class or interface of a method. */
		own: B.Node | null = null,
	) {
		this.generic = new Set([...typeNames(m), ...typeNames(own)]);
	}

	/** `(by?: number) => value(given, by)`. `value` names nothing that a parameter is called. */
	forward(value: B.Expression, given: readonly B.Expression[] = []): B.ArrowFunctionExpression {
		const taken = new Set(
			[value, ...given].flatMap((e) =>
				find(e, (n): n is B.Identifier => n.type === 'Identifier').map((n) => n.name),
			),
		);
		const params = this.parameters(given.length, taken);
		const args = params.map((p) =>
			p.type === 'RestElement'
				? ({ type: 'SpreadElement', argument: id(nameOf(p)) } as B.SpreadElement)
				: id(nameOf(p)),
		);
		const made = call(value, [...given, ...args] as B.Expression[]);
		const gives = this.gives();
		const isVoid = this.isVoid();
		return {
			type: 'ArrowFunctionExpression',
			params,
			body: isVoid ? block([run(made)]) : made,
			expression: !isVoid,
			async: false,
			...(gives && { returnType: typed(gives) }),
		} as unknown as B.ArrowFunctionExpression;
	}

	/** `(by?: number) => number`. */
	type(): B.TSType {
		const gives = this.gives() ?? (this.isVoid() ? VOID : ANY);
		return {
			type: 'TSFunctionType',
			parameters: this.parameters(0, new Set()),
			typeAnnotation: typed(copyOf(gives)),
		} as unknown as B.TSType;
	}

	/** `undo?(x: number): number`, as an interface says it. */
	declaration(name: string): B.TSMethodSignature {
		const t = this.type() as B.TSFunctionType;
		return {
			type: 'TSMethodSignature',
			kind: 'method',
			key: id(name),
			computed: false,
			optional: true,
			parameters: t.parameters,
			typeAnnotation: t.typeAnnotation,
		} as unknown as B.TSMethodSignature;
	}

	private parameters(from: number, taken: ReadonlySet<string>): (B.Identifier | B.RestElement)[] {
		return paramsOf(this.m)
			.slice(from)
			.map((p) => {
				const at = p.type === 'AssignmentPattern' ? p.left : p;
				if (at.type === 'RestElement') {
					const own = at.argument.type === 'Identifier' ? at.argument.name : 'items';
					const t = this.plain(annotationOf(at) ?? annotationOf(at.argument));
					return {
						type: 'RestElement',
						argument: id(this.name(own, taken)),
						...(t && { typeAnnotation: typed(t) }),
					} as unknown as B.RestElement;
				}
				const isOptional = p !== at || (at.type === 'Identifier' && at.optional === true);
				const t = this.plain(
					annotationOf(at) ??
						(p.type === 'AssignmentPattern' ? valueType(p.right, this.project) : null),
				);
				return {
					...id(this.name(at.type === 'Identifier' ? at.name : 'value', taken)),
					...(isOptional && { optional: true }),
					...(t && { typeAnnotation: typed(t) }),
				} as B.Identifier;
			});
	}

	private name(own: string, taken: ReadonlySet<string>): string {
		return taken.has(own) ? this.project.names.fresh(own) : own;
	}

	/** A type that says the same where the function is written; null for one that does not. */
	private plain(t: B.TSType | null): B.TSType | null {
		if (!t) return null;
		const isOwn = (n: B.Node): n is B.Identifier =>
			n.type === 'Identifier' && this.generic.has(n.name);
		return this.generic.size && find(t, isOwn).length ? null : copyOf(t);
	}

	private gives(): B.TSType | null {
		const t =
			(this.m as B.ClassMethod).returnType ?? (this.m as B.TSMethodSignature).typeAnnotation;
		const said = t?.type === 'TSTypeAnnotation' ? t.typeAnnotation : null;
		return said && !/^TS(?:TypePredicate|ThisType)$/.test(said.type) ? this.plain(said) : null;
	}

	private isVoid(): boolean {
		const gives = this.gives();
		if (gives) return gives.type === 'TSVoidKeyword';
		const { body } = this.m as { body?: B.Node };
		if (body?.type !== 'BlockStatement' || (this.m as B.ClassMethod).returnType) return false;
		const isReturn = (n: B.Node): n is B.ReturnStatement =>
			n.type === 'ReturnStatement' && !!n.argument;
		return !find(body, isReturn, (n) => !isFunction(n)).length;
	}
}

const VOID = { type: 'TSVoidKeyword' } as B.TSType;

const nameOf = (p: B.Identifier | B.RestElement): string =>
	p.type === 'Identifier' ? p.name : (p.argument as B.Identifier).name;
