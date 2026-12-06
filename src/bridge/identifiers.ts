// How a VBA name becomes a TypeScript identifier and back, one to one. A plain VBA name (a letter,
// then letters, digits and `_`) is written as it is. A name whose stem (the name without trailing
// underscores) is a reserved word gets one more `_` (`class` is `class_`, `class_` is `class__`).
// Any other name, which only a bracketed VBA name (`[a b]`) can be, is escaped: `$$`, then the name
// with each character outside `[A-Za-z0-9_]` as its code point in hex between dollars (`$$a$20$b`).
// No two VBA names give the same identifier, and only those identifiers decode: the way back
// reports any other spelling. The printer applies `tsBinding` to every identifier it writes, so no
// text reaches the output as an identifier unless it is one.

/** A JavaScript identifier (the characters only; reserved words are checked separately). */
const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$‌‍]*$/u;

/** A VBA name written as it is: a letter, then letters, digits and `_` (never a `$`). */
const PLAIN = /^\p{ID_Start}\p{ID_Continue}*$/u;

/**
 * Words a module-level or local binding may not be in strict-mode JavaScript, plus the globals a
 * binding should not shadow.
 */
export const JS_RESERVED: ReadonlySet<string> = new Set(
	(
		'arguments await break case catch class const continue debugger default delete do else enum ' +
		'eval export extends false finally for function if implements import in instanceof interface ' +
		'let new null package private protected public return static super switch this throw true try ' +
		'typeof undefined var void while with yield NaN Infinity globalThis'
	).split(' '),
);

/** Stems a VBA name is suffixed for: the reserved words, and `constructor`. */
export const NAME_RESERVED: ReadonlySet<string> = new Set([...JS_RESERVED, 'constructor']);

/** The prefix of an escaped name. No plain VBA name starts with `$`, so it cannot clash. */
const ESCAPED = '$$';

/** A name without its trailing underscores (`class__` is `class`). */
const stem = (name: string): string => name.replace(/_+$/, '');

/** `$20$` for a space: the code point in hex between two dollars. */
const escapeChar = (ch: string): string =>
	/[A-Za-z0-9_]/.test(ch) ? ch : `$${(ch.codePointAt(0) as number).toString(16)}$`;

/**
 * A VBA name as a TypeScript identifier: as it is when plain, a reserved stem with one more `_`,
 * anything else escaped (`[a b]` is `$$a$20$b`). One to one: see {@link vbaNameOf}.
 */
export function tsName(name: string): string {
	if (PLAIN.test(name)) return NAME_RESERVED.has(stem(name)) ? `${name}_` : name;
	return ESCAPED + Array.from(name, escapeChar).join('');
}

/** What an escaped identifier spells, or null when `ts` is not an escape. */
function unescape(ts: string): string | null {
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
		const hex = close > i + 1 ? ts.slice(i + 1, close) : '';
		const code = /^[0-9a-f]{1,6}$/.test(hex) ? Number.parseInt(hex, 16) : Number.NaN;
		if (!Number.isInteger(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff))
			return null;
		out += String.fromCodePoint(code);
		i = close + 1;
	}
	return out;
}

/** The VBA name an identifier stands for, and whether `ts` is the spelling {@link tsName} writes. */
export interface DecodedName {
	readonly name: string;
	/** False when no VBA name is written this way (`$$x`, `class`, `_x`): the way back reports it. */
	readonly canonical: boolean;
}

/**
 * The VBA name of a TypeScript identifier: escapes decoded, one `_` taken off a reserved stem.
 * An identifier {@link tsName} would not write gives its closest VBA name, marked not canonical.
 */
export function vbaNameOf(ts: string): DecodedName {
	if (ts.startsWith(ESCAPED)) {
		const name = unescape(ts);
		if (name !== null && name !== '' && tsName(name) === ts) return { name, canonical: true };
		return { name: name || ts, canonical: false };
	}
	if (PLAIN.test(ts) && NAME_RESERVED.has(stem(ts))) {
		return ts === stem(ts)
			? { name: ts, canonical: false }
			: { name: ts.slice(0, -1), canonical: true };
	}
	return { name: ts, canonical: PLAIN.test(ts) };
}

/**
 * The gate for any identifier the printer writes: unchanged when it may be written as a binding,
 * otherwise made one (a reserved word suffixed, anything else escaped). It never changes what the
 * translator wrote with {@link tsName}, nor the identifiers it generates.
 */
export function tsBinding(name: string): string {
	if (IDENTIFIER.test(name) && !JS_RESERVED.has(name)) return name;
	return tsName(name);
}

/** A property name as written: bare when it is an identifier, otherwise a quoted string. */
export const isPlainProperty = (name: string): boolean => /^[A-Za-z_$][\w$]*$/.test(name);
