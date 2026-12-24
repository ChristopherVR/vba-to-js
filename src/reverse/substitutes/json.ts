// `JSON.stringify` and `JSON.parse`, by procedures of the support module.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, type Out } from '../syntax';

const isNothing = (e: B.Node | undefined): boolean =>
	!e || e.type === 'NullLiteral' || (e.type === 'Identifier' && e.name === 'undefined');

export function jsonCall(
	x: ExpressionWriter,
	e: B.CallExpression,
	name: string,
	args: readonly B.Expression[],
): Out | null {
	const { support } = x.ctx.generated;
	const [value, second, indent] = args;
	if (!value) return null;
	if (!isNothing(second))
		return x.unsupported(
			e,
			`JSON.${name} with a function or a list of names has no VBA form: change the ${name === 'parse' ? 'result' : 'value'} itself`,
		);
	if (name === 'parse') {
		x.ctx.substitute(
			e,
			'JSON.parse gives a Scripting.Dictionary for an object (Windows only), and Null for null; text that is no JSON raises error 5',
		);
		return atom(`${support.call('JsonParse')}(${x.text(value)})`);
	}
	if (name !== 'stringify') return null;
	if (x.classOf(value))
		return x.unsupported(
			e,
			'JSON.stringify of a class instance has no VBA form: write an object literal of its fields',
		);
	x.ctx.substitute(
		e,
		'JSON.stringify writes Dictionaries, arrays and values, a Map as the object of its keys, and numbers with 15 digits',
	);
	return atom(
		`${support.call('JsonText')}(${x.text(value)}${isNothing(indent) ? '' : `, ${x.text(indent as B.Expression)}`})`,
	);
}
