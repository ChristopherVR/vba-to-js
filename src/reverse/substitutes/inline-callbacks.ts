// Function expressions the reverse translator writes in place rather than as function values:
// one called where it is made (`(() => { ... })()`), and the callback of an array method
// (`xs.map((x) => x * 2)`), which becomes a loop around the callback's body. The decision is made
// from the syntax alone, because the capture analysis (which must treat such a function as part
// of the one around it) runs before any type is known.
import type * as B from '@babel/types';

/** Array (and Map/Set) methods whose callback is written as a loop. */
export const CALLBACK_METHODS = new Set([
	'map',
	'filter',
	'forEach',
	'reduce',
	'some',
	'every',
	'find',
	'findIndex',
	'findLast',
	'findLastIndex',
	'reduceRight',
	'sort',
]);

export type InlineFunction = B.ArrowFunctionExpression | B.FunctionExpression;

const isFunctionExpression = (n: B.Node | undefined | null): n is InlineFunction =>
	!!n &&
	(n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression') &&
	!n.async &&
	!n.generator &&
	n.params.every((p) => p.type === 'Identifier');

/** A named function expression refers to itself, so it is a value, not written in place. */
const named = (fn: InlineFunction): boolean => fn.type === 'FunctionExpression' && !!fn.id;

/** The function a call runs in place: an immediately invoked one. */
export function immediateFunction(call: B.Node): InlineFunction | null {
	if (call.type !== 'CallExpression') return null;
	let callee: B.Node = call.callee;
	while (callee.type === 'ParenthesizedExpression') callee = callee.expression;
	return isFunctionExpression(callee) && !named(callee) ? callee : null;
}

const valued = new WeakSet<B.Node>();

/** Says that what a call takes stays a value (own-callbacks.ts). */
export const markValued = (call: B.Node): void => void valued.add(call);
export const isValued = (call: B.Node): boolean => valued.has(call);

/** The callback a call to an array method takes, when it is written in place. */
export function inlineCallback(call: B.Node): InlineFunction | null {
	if (call.type !== 'CallExpression' || valued.has(call)) return null;
	const callee = call.callee;
	if (
		callee.type !== 'MemberExpression' ||
		callee.computed ||
		callee.property.type !== 'Identifier'
	)
		return null;
	// `Array.from(source, (item, i) => ...)` maps the source with its second argument.
	const from =
		callee.object.type === 'Identifier' &&
		callee.object.name === 'Array' &&
		callee.property.name === 'from';
	if (!from && !CALLBACK_METHODS.has(callee.property.name)) return null;
	const first = call.arguments[from ? 1 : 0];
	if (!isFunctionExpression(first) || named(first)) return null;
	// `function` callbacks that use `this` or `arguments` see another `this`: not in place.
	if (first.type === 'FunctionExpression' && usesOwnThis(first)) return null;
	return first;
}

/** The function a call writes in place, if any. */
export function inlinedFunction(call: B.Node): InlineFunction | null {
	return immediateFunction(call) ?? inlineCallback(call);
}

function usesOwnThis(fn: B.FunctionExpression): boolean {
	let found = false;
	const stack: unknown[] = [fn.body];
	let budget = 1_000_000;
	while (stack.length > 0 && !found && budget-- > 0) {
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			stack.push(...n);
			continue;
		}
		const o = n as B.Node;
		if (typeof (o as { type?: unknown }).type !== 'string') continue;
		if (o.type === 'ThisExpression') found = true;
		if (o.type === 'Identifier' && o.name === 'arguments') found = true;
		if (o.type === 'FunctionExpression' || o.type === 'FunctionDeclaration') continue;
		for (const [k, v] of Object.entries(o))
			if (k !== 'loc' && v && typeof v === 'object') stack.push(v);
	}
	return found;
}
