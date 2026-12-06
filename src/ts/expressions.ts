// Prints expressions on one line with the fewest parentheses JavaScript's precedence allows.
import type { Expr, Param } from './ast';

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
			return UNARY;
		case 'postfix':
			return POSTFIX;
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

/** A string literal with single quotes. */
export function quote(value: string): string {
	let out = "'";
	for (const ch of value) {
		const code = ch.codePointAt(0) as number;
		if (ch === "'" || ch === '\\') out += `\\${ch}`;
		else if (ch === '\n') out += '\\n';
		else if (ch === '\r') out += '\\r';
		else if (ch === '\t') out += '\\t';
		else if (code < 0x20 || code === 0x2028 || code === 0x2029 || (code >= 0x7f && code < 0xa0))
			out += `\\u${code.toString(16).padStart(4, '0')}`;
		else out += ch;
	}
	return `${out}'`;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;

/** The text of a template literal part, escaped. */
function templateText(text: string): string {
	let out = '';
	for (const ch of text) {
		const code = ch.codePointAt(0) as number;
		if (ch === '`' || ch === '\\' || ch === '$') out += `\\${ch}`;
		else if (ch === '\n') out += '\\n';
		else if (ch === '\r') out += '\\r';
		else if (ch === '\t') out += '\\t';
		else if (code < 0x20 || code === 0x2028 || code === 0x2029)
			out += `\\u${code.toString(16).padStart(4, '0')}`;
		else out += ch;
	}
	return out;
}

/** Prints `e`, wrapping it in parentheses when its precedence is below `min`. */
export function printExpr(e: Expr, min = 0): string {
	const text = printBare(e);
	return precedence(e) < min ? `(${text})` : text;
}

export function printParams(params: readonly Param[]): string {
	return params
		.map((p) => {
			let s = p.rest ? `...${p.name}` : p.name;
			if (p.optional && !p.init) s += '?';
			if (p.type) s += `: ${p.type}`;
			if (p.init) s += ` = ${printExpr(p.init, ASSIGN + 1)}`;
			return s;
		})
		.join(', ');
}

const args = (list: readonly Expr[]): string => list.map((a) => printExpr(a, ASSIGN)).join(', ');

function printBare(e: Expr): string {
	switch (e.kind) {
		case 'id':
		case 'lit':
			return e.kind === 'id' ? e.name : e.text;
		case 'str':
			return quote(e.value);
		case 'binary': {
			const p = BINARY[e.op] ?? 13;
			const right = e.op === '**';
			// `-a ** b` is a syntax error, so a unary left operand of ** takes parentheses.
			const leftMin = right ? p + 1 : p;
			const left =
				right && (e.left.kind === 'unary' || precedence(e.left) === UNARY)
					? `(${printBare(e.left)})`
					: printExpr(e.left, leftMin);
			return `${left} ${e.op} ${printExpr(e.right, right ? p : p + 1)}`;
		}
		case 'unary': {
			const inner = printExpr(e.operand, UNARY);
			// `- -x` and `+ +x` keep a space so they do not read as `--x`.
			const glue = (e.op === '-' || e.op === '+') && inner.startsWith(e.op) ? ' ' : '';
			return `${e.op}${glue}${inner}`;
		}
		case 'postfix':
			return `${printExpr(e.operand, POSTFIX)}${e.op}`;
		case 'call': {
			const types = e.typeArgs?.length ? `<${e.typeArgs.join(', ')}>` : '';
			return `${printExpr(e.callee, CALL)}${types}(${args(e.args)})`;
		}
		case 'new':
			return `new ${printExpr(e.callee, CALL + 1)}(${args(e.args)})`;
		case 'member':
			return IDENT.test(e.name)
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
				: `{ ${e.entries.map((x) => `${x.name}: ${printExpr(x.value, ASSIGN)}`).join(', ')} }`;
		case 'template':
			return `\`${e.parts.map((p) => (typeof p === 'string' ? templateText(p) : `\${${printExpr(p)}}`)).join('')}\``;
		case 'arrow': {
			const params = `(${printParams(e.params)})`;
			if (Array.isArray(e.body)) throw new Error('block arrow bodies are not printed inline');
			const body = e.body as Expr;
			return `${params} => ${body.kind === 'assign' ? `(${printBare(body)})` : printExpr(body, ASSIGN)}`;
		}
	}
}
