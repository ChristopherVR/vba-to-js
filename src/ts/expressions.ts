// Prints expressions on one line with the fewest parentheses JavaScript's precedence allows.
import type { Expr, Param } from './ast';
import { isPlainProperty } from '../bridge/identifiers';
import { isJsMachinery } from '../bridge/names';
import { UnsafeOutputError } from './type-text';
import { binding, literal, propertyKey, reference, typeText } from './gate';
import { quote, templateText } from './strings';

/** Binding strength of binary operators (higher binds tighter). */
const BINARY: Readonly<Record<string, number>> = {
	'??': 4,
	'||': 5,
	'&&': 6,
	'|': 7,
	'^': 8,
	'&': 9,
	'==': 10,
	'!=': 10,
	'===': 10,
	'!==': 10,
	'<': 11,
	'>': 11,
	'<=': 11,
	'>=': 11,
	instanceof: 11,
	in: 11,
	'<<': 12,
	'>>': 12,
	'>>>': 12,
	'+': 13,
	'-': 13,
	'*': 14,
	'/': 14,
	'%': 14,
	'**': 15,
};

const ASSIGN = 2;
const COND = 3;
const UNARY = 16;
const POSTFIX = 17;
const CALL = 19;
const PRIMARY = 20;

/** The precedence of an expression's outermost operator. */
export function precedence(e: Expr): number {
	switch (e.kind) {
		case 'binary':
			return BINARY[e.op] ?? 13;
		case 'unary':
		case 'await':
			return UNARY;
		case 'postfix':
			return POSTFIX;
		case 'as':
			return BINARY['<']!;
		case 'assign':
		case 'arrow':
			return ASSIGN;
		case 'cond':
			return COND;
		case 'call':
		case 'new':
		case 'member':
		case 'index':
			return CALL;
		case 'lit':
			return e.text.startsWith('-') ? UNARY : PRIMARY;
		default:
			return PRIMARY;
	}
}

/** Prints `e`, wrapping it in parentheses when its precedence is below `min`. */
export function printExpr(e: Expr, min = 0): string {
	const text = printBare(e);
	return precedence(e) < min ? `(${text})` : text;
}

export function printParams(params: readonly Param[]): string {
	return params
		.map((p, i) => {
			let s = p.rest ? `...${binding(p.name)}` : binding(p.name);
			const optional = p.optional && !p.init;
			// TypeScript takes no `?` before a required parameter, such as the value of a setter.
			const inside = optional && params.slice(i + 1).some((q) => !q.optional && !q.init && !q.rest);
			if (optional && !inside) s += '?';
			if (p.type) s += `: ${typeText(p.type)}${inside ? ' | undefined' : ''}`;
			if (p.init) s += ` = ${printExpr(p.init, ASSIGN + 1)}`;
			return s;
		})
		.join(', ');
}

const typeArgs = (list: readonly string[] | undefined): string =>
	list?.length ? `<${list.map(typeText).join(', ')}>` : '';

const args = (list: readonly Expr[]): string => list.map((a) => printExpr(a, ASSIGN)).join(', ');

function printBare(e: Expr): string {
	switch (e.kind) {
		case 'id':
			return reference(e.name);
		case 'lit':
			return literal(e.text);
		case 'str':
			return quote(e.value);
		case 'spread':
			return `...${printExpr(e.operand, ASSIGN)}`;
		case 'await':
			return `await ${printExpr(e.operand, UNARY)}`;
		case 'binary': {
			const p = BINARY[e.op] ?? 13;
			const right = e.op === '**';
			// `-a ** b` is a syntax error, so a unary left operand of ** takes parentheses.
			const leftMin = right ? p + 1 : p;
			const left =
				e.left.kind === 'as' || (right && (e.left.kind === 'unary' || precedence(e.left) === UNARY))
					? `(${printBare(e.left)})`
					: printExpr(e.left, leftMin);
			const rightMin = e.right.kind === 'as' ? UNARY : right ? p : p + 1;
			return `${left} ${e.op} ${printExpr(e.right, rightMin)}`;
		}
		case 'unary': {
			const inner = printExpr(e.operand, UNARY);
			// `- -x` and `+ +x` keep a space so they do not read as `--x`.
			const glue = (e.op === '-' || e.op === '+') && inner.startsWith(e.op) ? ' ' : '';
			return `${e.op}${glue}${inner}`;
		}
		case 'as':
			return `${printExpr(e.operand, BINARY['<']!)} as ${e.type}`;
		case 'postfix':
			return `${printExpr(e.operand, POSTFIX)}${e.op}`;
		case 'call': {
			return `${printExpr(e.callee, CALL)}${typeArgs(e.typeArgs)}(${args(e.args)})`;
		}
		case 'new':
			return `new ${printExpr(e.callee, CALL + 1)}${typeArgs(e.typeArgs)}(${args(e.args)})`;
		case 'member':
			// The translator reaches these through vbMember, vbSetMember and vbCall; one written as a
			// plain member is a path it missed, refused rather than printed.
			if (isJsMachinery(e.name)) throw new UnsafeOutputError('the member name', e.name);
			return isPlainProperty(e.name) && !e.quoted
				? `${printExpr(e.object, CALL)}.${e.name}`
				: `${printExpr(e.object, CALL)}[${quote(e.name)}]`;
		case 'index':
			return `${printExpr(e.object, CALL)}[${printExpr(e.index)}]`;
		case 'assign':
			return `${printExpr(e.target, CALL)} ${e.op} ${printExpr(e.value, ASSIGN)}`;
		case 'cond':
			return `${printExpr(e.test, COND + 1)} ? ${printExpr(e.then, ASSIGN)} : ${printExpr(e.else, ASSIGN)}`;
		case 'array':
			return `[${args(e.items)}]`;
		case 'object':
			return e.entries.length === 0
				? '{}'
				: `{ ${e.entries.map((x) => `${propertyKey(x.name, 'object')}: ${printExpr(x.value, ASSIGN)}`).join(', ')} }`;
		case 'template':
			return `\`${e.parts.map((p) => (typeof p === 'string' ? templateText(p) : `\${${printExpr(p)}}`)).join('')}\``;
		case 'arrow': {
			const params = `${e.async ? 'async ' : ''}(${printParams(e.params)})`;
			if (Array.isArray(e.body)) throw new Error('block arrow bodies are not printed inline');
			const body = e.body as Expr;
			return `${params} => ${body.kind === 'assign' || body.kind === 'object' ? `(${printBare(body)})` : printExpr(body, ASSIGN)}`;
		}
	}
}
