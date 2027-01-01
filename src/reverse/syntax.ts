// VBA expression text: operator precedence, parentheses and literals. Every expression the
// reverse translator writes is an `Out`, its text with the precedence of its outermost operator,
// so a parent adds parentheses only where VBA needs them.
import type * as B from '@babel/types';

/** VBA operator precedence ([MS-VBAL] 5.6.9), higher binds tighter. */
export const PREC = {
	imp: 1,
	eqv: 2,
	xor: 3,
	or: 4,
	and: 5,
	not: 6,
	compare: 7,
	concat: 8,
	add: 9,
	mod: 10,
	intDiv: 11,
	mul: 12,
	neg: 13,
	pow: 14,
	/** `New C`, parenthesized before a member: `(New C).Tag`. */
	new: 15,
	atom: 20,
} as const;

/** A written expression and the precedence of its outermost operator. */
export interface Out {
	readonly text: string;
	readonly prec: number;
}

/** Whether an expression runs a call, which VBA may write as a bare name. */
export const isCall = (e: B.Node): boolean =>
	e.type === 'CallExpression' ||
	e.type === 'OptionalCallExpression' ||
	((e.type === 'TSNonNullExpression' ||
		e.type === 'TSAsExpression' ||
		e.type === 'ParenthesizedExpression') &&
		isCall(e.expression)) ||
	(e.type === 'AwaitExpression' && isCall(e.argument));

export const atom = (text: string): Out => ({ text, prec: PREC.atom });

/** The text of `e`, in parentheses when it binds looser than `min`. */
export const wrap = (e: Out, min: number): string => (e.prec < min ? `(${e.text})` : e.text);

/** The VBA operators and their precedence. */
export const BINARY_PREC: Readonly<Record<string, number>> = {
	'^': PREC.pow,
	'*': PREC.mul,
	'/': PREC.mul,
	'\\': PREC.intDiv,
	Mod: PREC.mod,
	'+': PREC.add,
	'-': PREC.add,
	'&': PREC.concat,
	'=': PREC.compare,
	'<>': PREC.compare,
	'<': PREC.compare,
	'<=': PREC.compare,
	'>': PREC.compare,
	'>=': PREC.compare,
	Like: PREC.compare,
	Is: PREC.compare,
	And: PREC.and,
	Or: PREC.or,
	Xor: PREC.xor,
	Eqv: PREC.eqv,
	Imp: PREC.imp,
};

/** `l op r`, left-associative as every VBA binary operator is. */
export function binaryOut(op: string, l: Out, r: Out): Out {
	const p = BINARY_PREC[op] ?? PREC.compare;
	return { text: `${wrap(l, p)} ${op} ${wrap(r, p + 1)}`, prec: p };
}

/** `-x` and `Not x`. */
export function unaryOut(op: '-' | 'Not', operand: Out): Out {
	if (op === 'Not') return { text: `Not ${wrap(operand, PREC.compare)}`, prec: PREC.not };
	const inner = wrap(operand, PREC.neg);
	return { text: inner.startsWith('-') ? `- ${inner}` : `-${inner}`, prec: PREC.neg };
}

/** The VBA constants for control characters a string literal cannot hold. */
const CONTROL: Readonly<Record<string, string>> = {
	'\r\n': 'vbCrLf',
	'\r': 'vbCr',
	'\n': 'vbLf',
	'\t': 'vbTab',
	'\0': 'vbNullChar',
};

/** Half of a character such as an emoji, or a line end: no code page a module is kept in has it. */
const beyondAnsi = (code: number): boolean =>
	code === 0x2028 || code === 0x2029 || (code >= 0xd800 && code <= 0xdfff);

/** What windows-1252 has beyond Latin-1. */
const WINDOWS = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–\u2014˜™š›œžŸ');

/** What a module of the VBA editor does not hold: it is in the code page of Windows, 1252 as a rule. */
export const beyondWindows = (c: string): boolean =>
	(c > '\xff' && !WINDOWS.has(c)) || (c >= '\x7f' && c < '\xa0');

/**
 * A string as a VBA expression: `"a""b"`, with control characters joined in (`"a" & vbLf`), and any
 * other that a module may not hold as `ChrW(8594)`. Text that came from a VBA module (`isKept`) goes
 * back as it was.
 */
export function stringOut(value: string, isKept = false): Out {
	const isBeyond = (c: string): boolean =>
		isKept ? beyondAnsi(c.charCodeAt(0)) : beyondWindows(c);
	const parts: string[] = [];
	let text = '';
	for (let i = 0; i < value.length; i++) {
		const pair = value.slice(i, i + 2);
		const ch = value[i] as string;
		const named = CONTROL[pair] ?? CONTROL[ch];
		const code = ch.charCodeAt(0);
		if (named || code < 32 || code === 0x85 || isBeyond(ch)) {
			if (text) parts.push(`"${text}"`);
			text = '';
			parts.push(named ?? `${code < 32 ? 'Chr' : 'ChrW'}(${code})`);
			if (CONTROL[pair]) i++;
		} else text += ch === '"' ? '""' : ch;
	}
	if (text || parts.length === 0) parts.push(`"${text}"`);
	return parts.length === 1
		? atom(parts[0] as string)
		: { text: parts.join(' & '), prec: PREC.concat };
}

/** Whether a string can be written without a call of Chr or ChrW, which no Const can have. */
export const isConstantText = (value: string, isKept: boolean): boolean =>
	!/Chr/.test(stringOut(value, isKept).text.replace(/"[^"]*"/g, ''));

/** A number literal as VBA writes it (`&HFF`, `1E+21`, `0.5`). */
export function numberOut(value: number, raw: string | undefined): Out {
	const text = raw?.replace(/_/g, '') ?? String(value);
	let out: string;
	// VBA reads `&H8000` to `&HFFFF` as negative Integers: a larger value takes the Long suffix
	// `&`, and one past Long's range is written in decimal.
	const radix = /^0[xX]/.test(text) ? 'H' : /^0[oO]/.test(text) ? 'O' : null;
	if (radix && value >= 0x8000 && value <= 0x7fffffff)
		out = `&${radix}${text.slice(2).toUpperCase()}&`;
	else if (radix && value > 0x7fffffff) out = String(value);
	else if (radix) out = `&${radix}${text.slice(2).toUpperCase()}`;
	else if (/^0[bB]/.test(text) || !Number.isFinite(value)) out = String(value);
	else if (/[eE]/.test(text)) out = text.toUpperCase().replace(/E(\d)/, 'E+$1');
	else out = text.startsWith('.') ? `0${text}` : text;
	return atom(out);
}

/** A date as a VBA date literal: `#1/2/2024#`, `#3/20/2024 6:00:00 PM#`, `#10:30:00 AM#`. */
export function dateOut(parts: readonly number[]): Out {
	const [y = 1899, m = 12, d = 30, h = 0, mi = 0, s = 0] = parts;
	const date = `${m}/${d}/${y}`;
	const hasTime = h !== 0 || mi !== 0 || s !== 0;
	const time = `${h % 12 === 0 ? 12 : h % 12}:${String(mi).padStart(2, '0')}:${String(s).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
	// Day zero (12/30/1899) is how VBA holds a time alone: `#12:00:00 AM#` is midnight.
	if (y === 1899 && m === 12 && d === 30) return atom(`#${time}#`);
	return atom(hasTime ? `#${date} ${time}#` : `#${date}#`);
}
