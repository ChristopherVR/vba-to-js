// Names that Excel takes nearly everywhere but at the start of a statement, where it reads a statement of
// its own (`Name a As b`, `Line Input #1, s`, `Width #1, 80`, `Mid(s, 1) = t`): a call of one is
// written with Call (`Call name(1)`), and a store into an element of one with Let.

import { withoutMarks } from './own-names';

const WORDS = new Set(['go', 'line', 'name', 'property', 'width']);

/** Names of VBA's own, which are the program's only when they are marked as that. */
const LIBRARY = new Set(['error', 'mid', 'midb']);

/** Whether `word` is one of the names, and the program's. */
function isRead(word: string): boolean {
	const name = withoutMarks(word).toLowerCase();
	return WORDS.has(name) || (name !== word.toLowerCase() && LIBRARY.has(name));
}

/** What follows such a name where it is read as it should be (a store, a member, a field of a
 * type), or where the statement of that name is meant. */
const READ_WELL = /^(?:\.| = | As | #| Input )|^ \S.* As /;

const pairs: Readonly<Record<string, number>> = { '(': 1, '[': 1, ')': -1, ']': -1 };

/** Where the arguments, the ` = ` or the end follow what `line` starts with: `name(i).Add`. */
function endOfPath(line: string): number {
	let depth = 0;
	let text = false;
	for (let i = 0; i < line.length; i++) {
		const c = line[i] as string;
		if (c === '"') text = !text;
		else if (!text) depth += pairs[c] ?? 0;
		if (c === ' ' && depth === 0 && !text) return i;
	}
	return line.length;
}

/** A statement of the program's own names, so that Excel reads it as that. */
export function legalStart(line: string): string {
	const [word = ''] = /^[A-Za-z]\w*/.exec(line) ?? [];
	if (!word || !isRead(word)) return line;
	if (READ_WELL.test(line.slice(word.length).replace(/"[^"]*"/g, '""'))) return line;
	const end = endOfPath(line);
	const rest = line.slice(end);
	if (rest.startsWith(' As ')) return line;
	if (rest.startsWith(' = ')) return `Let ${line}`;
	return `Call ${line.slice(0, end)}${rest ? `(${rest.trim()})` : ''}`;
}
