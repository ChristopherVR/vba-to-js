// Functions that are values. The dispatcher (lambda-site.ts) calls them with the arguments it got, so
// one that was left out arrives as a missing Variant, which takes no default of VBA's; a rest parameter
// is one array of what is left; and an array that the function changes is passed ByRef on the whole way.
import type * as B from '@babel/types';
import { changesOf } from './array-changes';
import type { FunctionDetails, Made } from './desugar/rewrite';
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
	/** Those that may be undefined: a missing Variant is not Empty in VBA. */
	readonly maybe: readonly number[];
	/** Those of them that are objects in VBA, which takes Nothing for one and not Empty. */
	readonly objects?: readonly number[];
	/** What the function says of itself, where the program asks. */
	readonly told?: FunctionDetails | undefined;
}

/** Whether a function may change an array it gets, or gives the caller's variable another one. */
export function changes(fn: Pick<FunctionLike, 'body'>, name: string): boolean {
	const isIt = (e: B.Node): boolean => e.type === 'Identifier' && e.name === name;
	const calls = changesOf(
		fn.body,
		isIt,
		(call, _, whole) => whole && call.callee.type === 'Identifier',
	);
	if (calls.length) return true;
	// (Only a store back into the parameter is left: see desugar/array-parameters.ts.)
	let found = false;
	visitAll(fn.body, (n) => {
		found ||= n.type === 'AssignmentExpression' && isIt(n.left);
	});
	return found;
}

export const isArrayType = (t: B.Node | null | undefined): boolean =>
	t?.type === 'TSArrayType' ||
	(t?.type === 'TSTypeOperator' && isArrayType(t.typeAnnotation)) ||
	(t?.type === 'TSTypeReference' &&
		t.typeName.type === 'Identifier' &&
		t.typeName.name === 'Array');

/** Whether a parameter's own type lets it be undefined. */
const mayBeUndefined = (t: B.Node | null | undefined): boolean =>
	t?.type === 'TSUnknownKeyword' ||
	t?.type === 'TSAnyKeyword' ||
	t?.type === 'TSUndefinedKeyword' ||
	(t?.type === 'TSUnionType' && t.types.some(mayBeUndefined));

/** `fewest`: how many arguments every call gives, where no type says which may be left out. */
export function parametersOf(
	fn: Pick<FunctionLike, 'params' | 'body'>,
	fewest = Infinity,
): Parameters {
	const changed = fn.params.flatMap((p, i) => {
		const own = p.type === 'TSParameterProperty' ? p.parameter : p;
		if (own.type !== 'Identifier') return [];
		if ((own as Made).changed) return [i];
		return own.typeAnnotation?.type === 'TSTypeAnnotation' &&
			isArrayType(own.typeAnnotation.typeAnnotation) &&
			changes(fn, own.name)
			? [i]
			: [];
	});
	const maybe = fn.params.flatMap((p, i) =>
		p.type === 'Identifier' &&
		!p.optional &&
		(p.typeAnnotation?.type === 'TSTypeAnnotation'
			? mayBeUndefined(p.typeAnnotation.typeAnnotation)
			: i >= fewest)
			? [i]
			: [],
	);
	const rest = fn.params.at(-1)?.type === 'RestElement';
	return { count: fn.params.length, rest, changed, maybe, told: (fn as Made).told };
}

/** Whether a function is called through a value, somewhere in the program. */
export function isValue(fn: FunctionLike, ctx: ModuleContext): boolean {
	if (!ctx.handwritten) return false;
	if (ctx.lambdas?.hoisted.has(fn)) return true;
	return fn.type === 'FunctionDeclaration' && !!fn.id && ctx.program.functions.isPassed(fn.id.name);
}
