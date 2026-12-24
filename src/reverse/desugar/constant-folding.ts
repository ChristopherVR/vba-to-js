// Constants in the code a pass has put values into: texts, and the tests that are known then.
import type * as B from '@babel/types';
import { truth } from './own-class';
import { copyOf, rewrite } from './rewrite';

export const bareOf = (n: B.Node): B.Node =>
	n.type === 'TSAsExpression' ||
	n.type === 'ParenthesizedExpression' ||
	n.type === 'TSNonNullExpression' ||
	n.type === 'TSSatisfiesExpression'
		? bareOf(n.expression)
		: n;

const LITERAL = /^(?:String|Numeric|Boolean)Literal$/;

export const text = (value: string): B.StringLiteral =>
	({ type: 'StringLiteral', value }) as B.StringLiteral;

/** A literal that an expression is: `'x'`, `String('x')`, `'a' + 'b'`, a template of them. */
export function constantOf(e: B.Node): B.Expression | null {
	const n = bareOf(e);
	if (LITERAL.test(n.type)) return copyOf(n) as B.Expression;
	if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 'String') {
		const v = n.arguments[0] && constantOf(n.arguments[0]);
		return v?.type === 'StringLiteral' ? v : null;
	}
	if (
		n.type === 'CallExpression' &&
		n.callee.type === 'MemberExpression' &&
		n.callee.property.type === 'Identifier' &&
		n.callee.property.name === 'toString' &&
		!n.arguments.length
	) {
		const v = constantOf(n.callee.object);
		return v?.type === 'StringLiteral' ? v : null;
	}
	if (n.type === 'TemplateLiteral') {
		let out = '';
		for (const [i, q] of n.quasis.entries()) {
			const part = n.expressions[i];
			const v = part ? constantOf(part) : text('');
			if (!v) return null;
			out += (q.value.cooked ?? '') + String((v as B.StringLiteral).value);
		}
		return text(out);
	}
	if (n.type === 'BinaryExpression' && n.operator === '+') {
		const [a, b] = [constantOf(n.left), constantOf(n.right)];
		if (a?.type === 'StringLiteral' && b?.type === 'StringLiteral') return text(a.value + b.value);
	}
	return null;
}

/** Works out comparisons and texts of constants. */
export function foldConstants(root: B.Node): void {
	rewrite(root, (n) => {
		if (n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator)) {
			const [a, b] = [constantOf(n.left), constantOf(n.right)] as (B.StringLiteral | null)[];
			if (a && b) return truth((a.value === b.value) === n.operator.startsWith('='));
		}
		if (/^(?:Call|Template|Binary)/.test(n.type)) return constantOf(n) ?? undefined;
		return undefined;
	});
	rewrite(root, (n) => {
		const inner = n.type === 'UnaryExpression' && n.operator === '!' ? n.argument : null;
		return inner?.type === 'BooleanLiteral' ? truth(!inner.value) : undefined;
	});
}
