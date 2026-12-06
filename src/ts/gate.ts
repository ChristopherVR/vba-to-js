// The output gate: every name, type and comment the printer writes passes through here, so text
// from a VBA module (a bracketed name, a comment, a kept line) can only ever land in the output as
// an identifier, a quoted string, a checked type or a comment that ends where its line ends.
import { isPlainProperty, tsBinding } from '../bridge/identifiers';
import { quote } from './strings';
import { UnsafeOutputError } from './type-text';

export { typeText, UnsafeOutputError } from './type-text';

/** Expressions written as the keyword they are, never renamed. */
const KEYWORD_EXPRESSIONS: ReadonlySet<string> = new Set([
	'this',
	'super',
	'undefined',
	'null',
	'debugger',
]);

/** A binding or a reference to one: an identifier, escaped when the name is not one. */
export const binding = (name: string): string => tsBinding(name);

/** An identifier expression: a keyword expression as it is, any other name as a binding. */
export const reference = (name: string): string =>
	KEYWORD_EXPRESSIONS.has(name) ? name : tsBinding(name);

/**
 * A property name in a declaration (class member, interface field, enum member, object key):
 * bare when it is an identifier, otherwise a string. `constructor` and `__proto__`, which a bare
 * or quoted key would give a special meaning, become computed keys.
 */
export function propertyKey(name: string, special: 'class' | 'object' | 'none' = 'none'): string {
	if (special === 'class' && name === 'constructor') return `[${quote(name)}]`;
	if (special === 'object' && name === '__proto__') return `[${quote(name)}]`;
	return isPlainProperty(name) ? name : quote(name);
}

/** The text of a literal: a number, a bigint or one of the literal keywords. */
const LITERAL =
	/^(?:-?(?:\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?n?|0[xX][\da-fA-F]+n?|0[oO][0-7]+|0[bB][01]+|Infinity)|true|false|null|undefined|this|NaN)$/;

/** `text` when it is a literal; throws {@link UnsafeOutputError} otherwise. */
export function literal(text: string): string {
	if (!LITERAL.test(text)) throw new UnsafeOutputError('the literal', text);
	return text;
}

/** Characters that end a line in JavaScript but not in VBA, written escaped inside comments. */
const SEPARATORS = /[\u2028\u2029]/g;

/**
 * A comment's text as the lines it fills, one `//` each: a VBA comment continued with ` _` spans
 * several physical lines, and every one of them must stay a comment.
 */
export const commentLines = (text: string): string[] =>
	text
		.split(/\r\n|\r|\n/)
		.map((line) =>
			line.replace(SEPARATORS, (c) => `\\u${(c.codePointAt(0) as number).toString(16)}`),
		);

/** A module path in an import, as a string. */
export const modulePath = (from: string): string => quote(from);
