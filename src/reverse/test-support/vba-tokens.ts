// Test helper: a VBA module as the comparison reads it before parsing: its comments, and its
// tokens with casing, whitespace, blank lines and line continuations left out.
import { tokenize, type Token } from 'vba-interpreter/lang';

/** The comments of a module, trimmed, in order. */
export function comments(source: string): string[] {
	return tokenize(source)
		.trivia.filter((t) => t.kind !== 'continuation')
		.map((t) => t.text.replace(/^(?:'|rem\b)/i, '').trim());
}

function tokenText(t: Token): string {
	if (t.kind === 'word') return t.text.toLowerCase();
	if (t.kind === 'number') return `n:${t.value}`;
	return t.kind === 'newline' ? '\n' : `${t.kind}:${t.text}`;
}

/** The tokens of a module without header lines, collapsing blank lines. */
export function tokens(source: string): string[] {
	const out: string[] = [];
	for (const t of tokenize(source).tokens) {
		const text = tokenText(t);
		if (text === '\n' && (out.length === 0 || out.at(-1) === '\n')) continue;
		out.push(text);
	}
	while (out.at(-1) === '\n') out.pop();
	return out;
}

/** The module name line: the export format's, not part of the program. */
export const withoutName = (source: string): string =>
	source.replace(/^Attribute\s+VB_Name\s*=.*$/im, '');
