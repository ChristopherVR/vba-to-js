// Text read as a number (`Number(x)`, `parseInt(x)`), with Null for NaN.
import type * as B from '@babel/types';
import { nameOf } from './name-index';
import type { NumberFlow } from './number-flow';
import { support, typeRef } from './support-call';

const READS = new Set(['Number', 'parseInt', 'parseFloat']);

/** The type of a number that may be NaN: a Variant. */
export const notNumber = (): B.TSType => typeRef(' NaN');

export class NumberReads {
	constructor(private readonly flow: NumberFlow) {}

	/** How a call reads text as a number: all of it, or what it starts with. */
	how(e: B.Node): 'whole' | 'leading' | null {
		if (e.type === 'UnaryExpression' && e.operator === '+') return 'whole';
		if (e.type !== 'CallExpression') return null;
		const c = e.callee;
		if (c.type === 'MemberExpression' && !c.computed) {
			const name = nameOf(c.property);
			if (name === 'getTime') return 'leading';
			if (name === 'charCodeAt') return 'whole';
			if (name === 'parse' && this.flow.isGlobal(c.object, 'Date')) return 'leading';
			return this.flow.isGlobal(c.object, 'Number') && READS.has(name ?? '') ? 'leading' : null;
		}
		if (c.type !== 'Identifier' || !READS.has(c.name) || !this.flow.isGlobal(c, c.name))
			return null;
		if (!e.arguments[0] || this.flow.isBig(e.arguments[0])) return null;
		return c.name === 'Number' ? 'whole' : 'leading';
	}

	/** `Number(x)`, `+x`, `parseInt(x)` or `parseFloat(x)` with Null for NaN. */
	orNull(e: B.Node): B.CallExpression | null {
		if (e.type === 'UnaryExpression') return support('NumberOrNull', [e.argument], notNumber());
		if (e.type !== 'CallExpression') return null;
		const [value, radix] = e.arguments;
		const c = e.callee;
		const name = c.type === 'Identifier' ? c.name : nameOf((c as B.MemberExpression).property);
		// The moment of an invalid Date.
		if (name === 'getTime') return support('DateMs', [(c as B.MemberExpression).object]);
		// What stands after the end of a text.
		if (name === 'charCodeAt')
			return support(
				'CodeOrNull',
				[
					(c as B.MemberExpression).object,
					value ?? ({ type: 'NumericLiteral', value: 0 } as B.Node),
				],
				notNumber(),
			);
		if (!value) return null;
		if (name === 'parse') return support('DateMs', [support('ParseDate', [value])]);
		if (name === 'Number') return support('NumberOrNull', [value], notNumber());
		if (name === 'parseFloat') return support('LeadingNumber', [value], notNumber());
		return support('LeadingInteger', radix ? [value, radix] : [value], notNumber());
	}
}
