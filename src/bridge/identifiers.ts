// How a VBA name becomes a TypeScript identifier and back. A bracketed VBA name (`[a b]`) may hold
// any character but `]` and a line break, so a name that is not already a TypeScript identifier is
// written in a reversible escaped form (`$$a$20$b`) that the way back decodes. The printer applies
// `tsBinding` to every identifier it writes, so no VBA name reaches the output as raw text.

/** A JavaScript identifier (the characters only; reserved words are checked separately). */
const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u;

/**
 * Words a module-level or local binding may not be in strict-mode JavaScript, plus the globals a
 * binding should not shadow. Such names get a `_` suffix (`class_`).
 */
export const JS_RESERVED: ReadonlySet<string> = new Set(
	(
		'arguments await break case catch class const continue debugger default delete do else enum ' +
		'eval export extends false finally for function if implements import in instanceof interface ' +
		'let new null package private protected public return static super switch this throw true try ' +
		'typeof undefined var void while with yield NaN Infinity globalThis'
	).split(' '),
);

/** The prefix of an escaped name. No plain VBA name starts with `$`, so it cannot clash. */
const ESCAPED = '$$';

/** Whether `name` may be written as a TypeScript binding as it is. */
export const isTsIdentifier = (name: string): boolean =>
	IDENTIFIER.test(name) && !JS_RESERVED.has(name) && !name.startsWith(ESCAPED);

/** `$20$` for a space: the code point in hex between two dollars. */
const escapeChar = (ch: string): string =>
	/[A-Za-z0-9_]/.test(ch) ? ch : `$${(ch.codePointAt(0) as number).toString(16)}$`;

/**
 * A name as a TypeScript binding: unchanged when it is one already, a reserved word with a `_`
 * suffix, anything else escaped (`[a b]` becomes `$$a$20$b`). Applying it twice changes nothing.
 */
export function tsBinding(name: string): string {
	if (isTsIdentifier(name)) return name;
	if (JS_RESERVED.has(name)) return `${name}_`;
	if (name.startsWith(ESCAPED)) {
		// An escaped name passes when it is the canonical escape of what it decodes to.
		const plain = decodeBinding(name);
		if (plain !== null && tsBinding(plain) === name) return name;
	}
	return ESCAPED + Array.from(name, escapeChar).join('');
}

/** The name an escaped binding stands for, or null when `ts` is not one. */
export function decodeBinding(ts: string): string | null {
	if (!ts.startsWith(ESCAPED)) return null;
	let out = '';
	for (let i = ESCAPED.length; i < ts.length;) {
		const ch = ts[i] as string;
		if (ch !== '$') {
			out += ch;
			i++;
			continue;
		}
		const close = ts.indexOf('$', i + 1);
		const code = close > i + 1 ? Number.parseInt(ts.slice(i + 1, close), 16) : Number.NaN;
		if (!Number.isInteger(code) || code > 0x10ffff || !/^[0-9a-f]+$/.test(ts.slice(i + 1, close)))
			return null;
		out += String.fromCodePoint(code);
		i = close + 1;
	}
	return out;
}

/** A property name as written: bare when it is an identifier, otherwise a quoted string. */
export const isPlainProperty = (name: string): boolean => /^[A-Za-z_$][\w$]*$/.test(name);
