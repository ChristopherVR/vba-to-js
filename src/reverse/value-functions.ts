// Functions that are values. The dispatcher (lambda-site.ts) calls them with the arguments it got, so
// one that was left out arrives as a missing Variant, which takes no default of VBA's; a rest parameter
// is one array of what is left; and an array that the function changes is passed ByRef on the whole way.
import type * as B from '@babel/types';
import type { ModuleContext } from './context';
import type { FunctionLike } from './function-shape';
import { visitAll } from './function-shape';

/** What the dispatcher has to know about the parameters of a function. */
export interface Parameters {
	readonly count: number;
	/** Whether the last one takes the rest of the arguments, as an array. */
	readonly rest: boolean;
	/** The arrays among them that the function changes, by their place. */
	readonly changed: readonly number[];
}

const CHANGES = /^(?:push|pop|shift|unshift|reverse|splice|fill|sort|copyWithin)$/;

/** Whether a function may change the items of a parameter: in a call it is passed to as well. */
export function changes(fn: FunctionLike, name: string): boolean {
	let found = false;
	const isIt = (e: B.Node | null | undefined): boolean =>
		(e?.type === 'Identifier' && e.name === name) ||
		(e?.type === 'TSNonNullExpression' && isIt(e.expression));
	const isPart = (e: B.Node): boolean => e.type === 'MemberExpression' && isIt(e.object);
	visitAll(fn.body, (n) => {
		if (n.type === 'AssignmentExpression' && isPart(n.left)) found = true;
		else if (n.type === 'UpdateExpression' && isPart(n.argument)) found = true;
		else if (n.type === 'CallExpression') {
			const { callee } = n;
			if (callee.type === 'Identifier') found ||= n.arguments.some(isIt);
			else if (
				callee.type === 'MemberExpression' &&
				isIt(callee.object) &&
				callee.property.type === 'Identifier'
			)
				found ||= CHANGES.test(callee.property.name);
		}
	});
	return found;
}

export const isArrayType = (t: B.Node | null | undefined): boolean =>
	t?.type === 'TSArrayType' ||
	(t?.type === 'TSTypeOperator' && isArrayType(t.typeAnnotation)) ||
	(t?.type === 'TSTypeReference' &&
		t.typeName.type === 'Identifier' &&
		t.typeName.name === 'Array');

export function parametersOf(fn: FunctionLike): Parameters {
	const changed = fn.params.flatMap((p, i) =>
		p.type === 'Identifier' &&
		p.typeAnnotation?.type === 'TSTypeAnnotation' &&
		isArrayType(p.typeAnnotation.typeAnnotation) &&
		changes(fn, p.name)
			? [i]
			: [],
	);
	return { count: fn.params.length, rest: fn.params.at(-1)?.type === 'RestElement', changed };
}

/** Whether a function is called through a value, somewhere in the program. */
export function isValue(fn: FunctionLike, ctx: ModuleContext): boolean {
	if (!ctx.handwritten) return false;
	if (ctx.lambdas?.hoisted.has(fn)) return true;
	return fn.type === 'FunctionDeclaration' && !!fn.id && ctx.program.functions.isPassed(fn.id.name);
}
