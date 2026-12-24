// The model of the capture analysis (capture.ts): the scopes it resolves names in, the bindings
// they declare, and what the analysis records for the writers.
import type * as B from '@babel/types';
import type { VbaType } from '../types';

/** A function or a loop: what owns an environment. */
export type Owner = B.Node;

/** A declared name. */
export interface Binding {
	readonly name: string;
	/** The identifier that declares it. */
	readonly id: B.Identifier;
	/** The function that declares it. */
	readonly fn: B.Node;
	/** The function or loop whose environment holds it, when captured. */
	readonly owner: Owner;
	/** Declared in a loop's header (`for (let i ...)`) or an in-place function's parameters. */
	readonly header: boolean;
	/** A function: a nested function declaration, or a variable made from a function expression. */
	readonly callable: boolean;
	captured: boolean;
	/** The type it was declared with, once its declaration is written. */
	type?: VbaType;
}

export interface CaptureAnalysis {
	/** Bindings by the identifier that declares them. */
	readonly declared: Map<B.Identifier, Binding>;
	/** What each identifier reference resolves to. */
	readonly references: Map<B.Identifier, Binding>;
	/** The captured bindings of each owner, in declaration order. */
	readonly fields: Map<Owner, Binding[]>;
	/** The enclosing environment owner of each owner with an environment (and of each function). */
	readonly parent: Map<Owner, Owner | null>;
	/** The function each owner belongs to (a function owns itself). */
	readonly fnOf: Map<Owner, B.Node>;
	/** Nested functions that use a variable of an enclosing function (directly or not). */
	readonly needsEnv: Set<B.Node>;
	/** The nested functions, in source order. */
	readonly functions: B.Node[];
	/** The functions written in place (owners like loops, inside the function around them). */
	readonly inlined: Set<B.Node>;
	/** The variable a function expression is stored in when it is made (`const add = (n) => ...`). */
	readonly names: Map<B.Node, string>;
}

/** A block scope: the names it declares, in the function and environment owner around it. */
export class Scope {
	readonly names = new Map<string, Binding>();
	constructor(
		readonly parent: Scope | null,
		readonly fn: B.Node,
		readonly owner: Owner,
	) {}

	find(name: string): Binding | undefined {
		for (let s: Scope | null = this; s; s = s.parent) {
			const b = s.names.get(name);
			if (b) return b;
		}
		return undefined;
	}
}

/** The identifiers a pattern declares. */
export function patternIds(p: B.Node | null | undefined, out: B.Identifier[] = []): B.Identifier[] {
	if (!p) return out;
	switch (p.type) {
		case 'Identifier':
			out.push(p);
			break;
		case 'ObjectPattern':
			for (const prop of p.properties)
				patternIds(prop.type === 'RestElement' ? prop.argument : (prop.value as B.Node), out);
			break;
		case 'ArrayPattern':
			for (const e of p.elements) patternIds(e, out);
			break;
		case 'AssignmentPattern':
			patternIds(p.left, out);
			break;
		case 'RestElement':
			patternIds(p.argument, out);
			break;
		case 'TSParameterProperty':
			patternIds(p.parameter, out);
			break;
		default:
			break;
	}
	return out;
}

/** The node kinds that are functions, loops, and the keys the analysis does not walk. */
export const FUNCTIONS = new Set([
	'FunctionDeclaration',
	'FunctionExpression',
	'ArrowFunctionExpression',
	'ObjectMethod',
	'ClassMethod',
]);
export const LOOPS = new Set([
	'ForStatement',
	'ForInStatement',
	'ForOfStatement',
	'WhileStatement',
	'DoWhileStatement',
]);
export const SKIP_KEYS = new Set([
	'loc',
	'start',
	'end',
	'extra',
	'leadingComments',
	'trailingComments',
	'innerComments',
	'typeAnnotation',
	'returnType',
	'typeParameters',
	'typeArguments',
]);

/** Whether a declared name is annotated with a function type. */
export function isFunctionType(id: B.Identifier): boolean {
	const t = id.typeAnnotation;
	if (t?.type !== 'TSTypeAnnotation') return false;
	const a = t.typeAnnotation;
	return (
		a.type === 'TSFunctionType' ||
		(a.type === 'TSTypeReference' &&
			a.typeName.type === 'Identifier' &&
			a.typeName.name === 'Function')
	);
}
