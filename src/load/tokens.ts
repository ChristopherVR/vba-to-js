// A tokenizer for the JavaScript subset the emitter writes, used only to audit generated code.
// Anything outside the subset (template literals, regular expressions, block comments, unknown
// characters) is an error, so the audit fails closed.

export type TokenKind = 'id' | 'num' | 'str' | 'punct';

export interface Token {
	readonly kind: TokenKind;
	readonly text: string;
	readonly offset: number;
}

const PUNCT = [
	'...',
	'===',
	'!==',
	'=>',
	'<=',
	'>=',
	'&&',
	'||',
	'++',
	'--',
	'{',
	'}',
	'(',
	')',
	'[',
	']',
	';',
	',',
	'.',
	'<',
	'>',
	'+',
	'-',
	'*',
	'/',
	'%',
	'&',
	'|',
	'^',
	'!',
	'~',
	'?',
	':',
	'=',
];

export class AuditError extends Error {
	override readonly name = 'AuditError';
	constructor(message: string, offset: number) {
		super(`${message} (at offset ${offset})`);
	}
}

const isIdStart = (c: string): boolean => /[A-Za-z_$]/.test(c);
const isIdPart = (c: string): boolean => /[A-Za-z0-9_$]/.test(c);

export function tokenize(src: string): Token[] {
	const out: Token[] = [];
	let i = 0;
	while (i < src.length) {
		const c = src[i] as string;
		if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
			i++;
		} else if (c === '/' && src[i + 1] === '/') {
			while (i < src.length && src[i] !== '\n') i++;
		} else if (c === '/' && src[i + 1] === '*') {
			throw new AuditError('Block comments are not emitted', i);
		} else if (isIdStart(c)) {
			const start = i;
			while (i < src.length && isIdPart(src[i] as string)) i++;
			out.push({ kind: 'id', text: src.slice(start, i), offset: start });
		} else if (/[0-9]/.test(c)) {
			const start = i;
			while (i < src.length && /[0-9a-zA-Z.+-]/.test(src[i] as string)) {
				const ch = src[i] as string;
				if ((ch === '+' || ch === '-') && !/[eE]/.test(src[i - 1] as string)) break;
				i++;
			}
			const text = src.slice(start, i);
			if (!/^(?:\d+(?:\.\d+)?(?:e[+-]?\d+)?|\d+n)$/.test(text)) {
				throw new AuditError(`Unexpected number ${text}`, start);
			}
			out.push({ kind: 'num', text, offset: start });
		} else if (c === '"' || c === "'") {
			i = readString(src, i, out);
		} else {
			const p = PUNCT.find((x) => src.startsWith(x, i));
			if (!p) throw new AuditError(`Unexpected character ${JSON.stringify(c)}`, i);
			out.push({ kind: 'punct', text: p, offset: i });
			i += p.length;
		}
	}
	return out;
}

function readString(src: string, start: number, out: Token[]): number {
	const quote = src[start];
	let i = start + 1;
	while (i < src.length && src[i] !== quote) {
		if (src[i] === '\\') i++;
		if (src[i] === '\n') throw new AuditError('Unterminated string', start);
		i++;
	}
	if (i >= src.length) throw new AuditError('Unterminated string', start);
	out.push({ kind: 'str', text: src.slice(start, i + 1), offset: start });
	return i + 1;
}
