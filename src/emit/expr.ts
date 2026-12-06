// Prints IR expressions as JavaScript text. Every expression is printed fully parenthesised where
// precedence could matter, so the printer never has to reason about operator precedence.
import type { JsExpr, JsLiteral, JsStmt } from '../ir/nodes';
import { checkIdentifier, checkProperty, checkRtMember } from './names';

export type StatementPrinter = (body: readonly JsStmt[]) => string;

const LS = String.fromCharCode(0x2028);
/** The escapes as source text: a backslash, then `u2028` / `u2029`. */
const ESC_LS = `${String.fromCharCode(92)}u2028`;
const ESC_PS = `${String.fromCharCode(92)}u2029`;
const SEPARATORS = new RegExp('[\u2028\u2029]', 'g');

/** A JS literal as source text. Strings use JSON escaping plus U+2028/2029. */
export function literal(value: JsLiteral): string {
	if (value === undefined) return 'void 0';
	if (value === null) return 'null';
	if (typeof value === 'bigint') return `${value}n`;
	if (typeof value === 'number') {
		if (Number.isNaN(value)) return '(0/0)';
		if (!Number.isFinite(value)) return value > 0 ? '(1/0)' : '(-1/0)';
		if (Object.is(value, -0)) return '(-0)';
		return value < 0 ? `(${String(value)})` : String(value);
	}
	if (typeof value === 'boolean') return value ? 'true' : 'false';
	return JSON.stringify(value).replace(SEPARATORS, (c) => (c === LS ? ESC_LS : ESC_PS));
}

export class ExpressionPrinter {
	/** `inline` prints a statement list for an arrow body (supplied by the statement printer). */
	constructor(private readonly inline: StatementPrinter) {}

	print(e: JsExpr): string {
		switch (e.k) {
			case 'id':
				return checkIdentifier(e.name);
			case 'lit':
				return literal(e.value);
			case 'rt':
				return `$.${checkRtMember(e.member)}`;
			case 'prop':
				return `${this.operand(e.object)}.${checkProperty(e.prop)}`;
			case 'call':
				return `${this.operand(e.callee)}(${e.args.map((a) => this.print(a)).join(', ')})`;
			case 'bin':
				return `(${this.print(e.left)} ${e.op} ${this.print(e.right)})`;
			case 'unary':
				return `(${e.op}${e.op === '-' || e.op === '++' || e.op === '--' ? ' ' : ''}${this.print(e.operand)})`;
			case 'cond':
				return `(${this.print(e.test)} ? ${this.print(e.then)} : ${this.print(e.else)})`;
			case 'assign':
				return `(${this.print(e.target)} = ${this.print(e.value)})`;
			case 'array':
				return `[${e.items.map((a) => this.print(a)).join(', ')}]`;
			case 'seq':
				return `(${e.items.map((a) => this.print(a)).join(', ')})`;
			case 'await':
				return `(await ${this.print(e.operand)})`;
			case 'arrow': {
				const params = `(${e.params.map((p) => this.print(p)).join(', ')})`;
				const head = `${e.async ? 'async ' : ''}${params} => `;
				if (Array.isArray(e.body)) return `(${head}{ ${this.inline(e.body)} })`;
				return `(${head}(${this.print(e.body as JsExpr)}))`;
			}
		}
	}

	/** The object or callee position: identifiers, `$.x`, properties and calls need no parentheses. */
	private operand(e: JsExpr): string {
		const text = this.print(e);
		return e.k === 'id' || e.k === 'rt' || e.k === 'prop' || e.k === 'call' ? text : `(${text})`;
	}
}
