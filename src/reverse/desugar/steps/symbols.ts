// `[Symbol.iterator]` is a method with a plain name, and `{ value, done }` an object of a class:
// what the other passes over iterators then read.
import type * as B from '@babel/types';
import { find, id, isFunction, keyName, rewrite } from '../rewrite';
import { expression } from './code';
import { isListed } from './kinds';
import { isGenerator, type Model } from './model';

const SYMBOLS = new Set(['iterator', 'asyncIterator']);

const symbolOf = (n: B.Node | null | undefined): string | null =>
	n?.type === 'MemberExpression' &&
	!n.computed &&
	n.object.type === 'Identifier' &&
	n.object.name === 'Symbol' &&
	n.property.type === 'Identifier' &&
	SYMBOLS.has(n.property.name)
		? n.property.name
		: null;

const isSymbolUse = (n: B.Node): n is B.MemberExpression => symbolOf(n) !== null;

const ITERATOR_TYPE = /^(?:Async)?(?:Generator|Iterator|IterableIterator|IteratorObject)$/;

const isNext = (n: B.Node): n is B.CallExpression =>
	n.type === 'CallExpression' &&
	n.callee.type === 'MemberExpression' &&
	!n.callee.computed &&
	n.callee.property.type === 'Identifier' &&
	n.callee.property.name === 'next';

const isList = (n: B.Node): n is B.CallExpression => isListed(n);

/**
 * Whether a file has a generator, `Symbol.iterator` or an iterator type, or steps through the keys
 * or the values of a list.
 */
export const iterates = (program: B.Program): boolean =>
	(find(program, isNext).length > 0 && find(program, isList).length > 0) ||
	find(
		program,
		(n): n is B.Node =>
			isGenerator(n) ||
			isSymbolUse(n) ||
			(n.type === 'TSTypeReference' &&
				n.typeName.type === 'Identifier' &&
				ITERATOR_TYPE.test(n.typeName.name)),
	).length > 0;

/** Gives the methods named by a symbol, and their calls, a name. Other uses stay, to be refused. */
export function nameSymbols(model: Model): void {
	const nameOf = (symbol: string): string =>
		symbol === 'iterator' ? model.names.iterate : model.names.iterateAsync;
	for (const { program } of model.project.files)
		rewrite(program, (n) => {
			const at = n as unknown as { computed?: boolean; key?: B.Node };
			if (at.computed && at.key) {
				const symbol = symbolOf(at.key);
				if (symbol) {
					at.key = id(nameOf(symbol));
					at.computed = false;
				}
			}
			if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return;
			const symbol = n.callee.computed ? symbolOf(n.callee.property) : null;
			if (!symbol) return;
			n.callee.property = id(nameOf(symbol));
			n.callee.computed = false;
		});
}

const INTERFACE = /^(?:Async)?(?:Iterator|IterableIterator|Iterable|Generator)$/;

const RESULT = 'IteratorResult';

/** Whether a type is `IteratorResult<T>`, or a promise of one. */
function isResult(t: B.Node | null | undefined): boolean {
	if (t?.type === 'TSTypeAnnotation') return isResult(t.typeAnnotation);
	if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return false;
	return (
		t.typeName.name === RESULT ||
		(t.typeName.name === 'Promise' && isResult(t.typeParameters?.params[0]))
	);
}

/** The value and `done` of a literal `{ value, done }`. */
function stepParts(o: B.ObjectExpression): { value: B.Expression; done: B.Expression } | null {
	const parts = new Map<string, B.Expression>();
	for (const p of o.properties) {
		const key = p.type === 'ObjectProperty' ? keyName(p) : null;
		if (key === null || (key !== 'value' && key !== 'done')) return null;
		parts.set(key, (p as B.ObjectProperty).value as B.Expression);
	}
	if (!parts.size) return null;
	return {
		value: parts.get('value') ?? id('undefined'),
		done: parts.get('done') ?? expression('false'),
	};
}

/** Whether a function gives the `{ value, done }` of an iterator. */
export function givesSteps(f: B.Function): boolean {
	if (isResult(f.returnType)) return true;
	return (
		find(
			f.body,
			(n): n is B.ObjectExpression =>
				n.type === 'ObjectExpression' &&
				stepParts(n) !== null &&
				n.properties.some((p) => keyName(p) === 'done'),
			(n) => !isFunction(n),
		).length > 0
	);
}

/** Writes the `{ value, done }` that a function gives as objects of the step class. */
export function stepLiterals(model: Model, f: B.Function): void {
	rewrite(f, (n) => {
		if (n.type !== 'ObjectExpression') return;
		const parts = stepParts(n);
		if (!parts) return;
		model.needs.add('step');
		return expression('new $step($done, $value)', { step: model.names.step, ...parts });
	});
}

/** `IteratorResult<T>` is the step class, and an iterator without a class of its own an `object`. */
export function iteratorTypes(model: Model): void {
	for (const { program } of model.project.files)
		rewrite(program, (n) => {
			if (isFunction(n) && isResult(n.returnType)) stepLiterals(model, n);
			// VBA calls these members late bound: there is no interface to implement.
			if (n.type === 'ClassDeclaration' && n.implements)
				n.implements = n.implements.filter(
					(i) =>
						i.type !== 'TSExpressionWithTypeArguments' ||
						i.expression.type !== 'Identifier' ||
						!INTERFACE.test(i.expression.name),
				);
			// What a variable is given says which class it is.
			if (n.type === 'VariableDeclarator' && n.init && n.id.type === 'Identifier') {
				const t = n.id.typeAnnotation;
				if (
					t?.type === 'TSTypeAnnotation' &&
					t.typeAnnotation.type === 'TSTypeReference' &&
					t.typeAnnotation.typeName.type === 'Identifier' &&
					ITERATOR_TYPE.test(t.typeAnnotation.typeName.name)
				)
					delete n.id.typeAnnotation;
			}
			if (n.type !== 'TSTypeReference' || n.typeName.type !== 'Identifier') return;
			if (n.typeName.name === RESULT) {
				model.needs.add('step');
				return { type: 'TSTypeReference', typeName: id(model.names.step) } as B.TSTypeReference;
			}
			if (/^(?:Async)?(?:Generator|Iterator)$/.test(n.typeName.name))
				return { type: 'TSObjectKeyword' } as B.TSObjectKeyword;
			// These can be a list of the library too (`names.values()`).
			if (ITERATOR_TYPE.test(n.typeName.name)) return { type: 'TSAnyKeyword' } as B.TSAnyKeyword;
		});
}
