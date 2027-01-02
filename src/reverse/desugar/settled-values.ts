// What an expression over constants is: `'add:+'.split(':')[0]` is `'add'`. Only what can be told
// for certain is, and everything else stays as it is.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { isMember, memberName, nameOf } from './constructor-bodies';
import { keyName } from './rewrite';

type Known = ReadonlyMap<string, B.Expression>;

const text = (value: string): B.StringLiteral =>
	({ type: 'StringLiteral', value }) as B.StringLiteral;

/** The values as one array. */
export const arrayOf = (elements: readonly B.Expression[]): B.ArrayExpression => ({
	...({ type: 'ArrayExpression' } as B.ArrayExpression),
	elements: [...elements],
});

/** The text methods that give another text, or an array of them. */
function applied(on: string, how: string, args: readonly B.Node[]): B.Expression | null {
	if (!args.every((a) => a.type === 'StringLiteral' || a.type === 'NumericLiteral')) return null;
	const [first, second] = args.map((a) => (a as B.StringLiteral | B.NumericLiteral).value);
	if (how === 'split' && typeof first === 'string' && args.length === 1)
		return arrayOf(on.split(first).map(text));
	if (how === 'toUpperCase' && !args.length) return text(on.toUpperCase());
	if (how === 'toLowerCase' && !args.length) return text(on.toLowerCase());
	if (how === 'charAt' && typeof first === 'number') return text(on.charAt(first));
	if (how === 'slice' && typeof first === 'number' && typeof second !== 'string')
		return text(on.slice(first, second));
	return null;
}

/** `names[0]`, `ops.add` and `ops['add']` of an array or object of the file. */
function itemOf(n: B.MemberExpression, known: Known): B.Expression | null {
	const on = settled(n.object as B.Expression, known);
	const of = known.get(nameOf(on) ?? '') ?? on;
	const at = n.computed ? settled(n.property as B.Expression, known) : n.property;
	if (of.type === 'ArrayExpression' && at.type === 'NumericLiteral') {
		const item = of.elements[at.value];
		return item && item.type !== 'SpreadElement' ? item : null;
	}
	if (of.type !== 'ObjectExpression') return null;
	const name = n.computed ? (at.type === 'StringLiteral' ? at.value : null) : nameOf(at);
	const found = of.properties.filter((p) => p.type === 'SpreadElement' || keyName(p) === name);
	const [only] = found;
	return name !== null && found.length === 1 && only?.type === 'ObjectProperty'
		? (only.value as B.Expression)
		: null;
}

const isLiteral = (e: B.Node): boolean =>
	/^(?:String|Numeric|Boolean)Literal$/.test(e.type) ||
	(e.type === 'UnaryExpression' && e.operator === '-' && e.argument.type === 'NumericLiteral') ||
	(e.type === 'ArrayExpression' && e.elements.every((x) => !!x && isLiteral(x)));

/** The value of an expression, or the expression itself. */
export function settled(e: B.Expression, known: Known): B.Expression {
	const at = plain(e) as B.Expression;
	if (at.type === 'BinaryExpression' && at.operator === '+') {
		const [l, r] = [settled(at.left as B.Expression, known), settled(at.right, known)];
		return l.type === 'StringLiteral' && r.type === 'StringLiteral' ? text(l.value + r.value) : e;
	}
	if (at.type === 'CallExpression' && isMember(at.callee)) {
		const on = settled(at.callee.object as B.Expression, known);
		const how = memberName(at.callee);
		return (on.type === 'StringLiteral' && how && applied(on.value, how, at.arguments)) || e;
	}
	const item = isMember(at) ? itemOf(at, known) : null;
	return item && isLiteral(item) ? item : e;
}
