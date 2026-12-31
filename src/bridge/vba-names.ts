// The gate for names written as VBA. A plain name is written as it is; a name VBA reads as a
// keyword (`End`, `Rem`) or that holds other characters (`a b`) is bracketed (`[a b]`); a name a
// bracket cannot hold (one with `]` or a line break) has those characters replaced, and
// `vbaNameProblem` says so for a diagnostic. Nothing from a TypeScript name reaches VBA unbracketed
// unless it is a plain identifier.

import { tokenize } from 'vba-interpreter/lang';

/**
 * Words with a meaning of their own in some places. Excel takes them as names all the same (`Dim
 * step As Long`) and refuses them in brackets, so only new names avoid them.
 */
const CONTEXTUAL_WORDS = new Set(['lib', 'property', 'ptrsafe', 'step']);

/** Words that Excel refuses as names though no statement of the language has them. */
const REFUSED_WORDS = new Set(['local']);

/** Words that Excel takes as names, but not of the members of an Enum, in brackets either. */
const REFUSED_MEMBERS = new Set(['err', 'error', 'go', 'line', 'mid', 'midb', 'name', 'width']);

/** Whether Excel refuses a plain name as that of a member of an Enum. */
export const isRefusedMember = (name: string): boolean => REFUSED_MEMBERS.has(name.toLowerCase());

const keywordCache = new Map<string, boolean>();

const PLAIN = /^[A-Za-z][A-Za-z0-9_]*$/;

/** Characters a bracketed name cannot hold: `]`, line breaks and other control characters. */
const UNBRACKETABLE = /[\]\u0000-\u001f\u007f\u0085\u2028\u2029]/gu;

/** Why `name` cannot be written as VBA as it is, or null when it can (bracketed or not). */
export function vbaNameProblem(name: string): string | null {
	if (name === '') return 'an empty name';
	UNBRACKETABLE.lastIndex = 0;
	if (UNBRACKETABLE.test(name)) return 'a name with `]` or a line break, which VBA cannot hold';
	return null;
}

/** Whether VBA reads `name` as a keyword rather than a name. */
export function isVbaKeyword(name: string): boolean {
	if (name.length > 24 || !PLAIN.test(name)) return false;
	const key = name.toLowerCase();
	const known = keywordCache.get(key);
	if (known !== undefined) return known;
	const token = tokenize(key).tokens[0];
	const keyword =
		key === 'rem' ||
		CONTEXTUAL_WORDS.has(key) ||
		REFUSED_WORDS.has(key) ||
		(token?.kind === 'word' && token.keyword !== null);
	if (keywordCache.size >= 4096) keywordCache.clear();
	keywordCache.set(key, keyword);
	return keyword;
}

/**
 * A name as VBA text: plain names as they are, reserved words and other characters bracketed, and
 * characters no bracket may hold replaced with `_` (see {@link vbaNameProblem}). `member` is for
 * the part after a dot, where keywords are names (`.End`, `.Print`).
 */
export function vbaName(name: string, member = false): string {
	const isName = member || CONTEXTUAL_WORDS.has(name.toLowerCase()) || !isVbaKeyword(name);
	if (PLAIN.test(name) && isName) return name;
	const safe = name === '' ? '_' : name.replace(UNBRACKETABLE, '_');
	return `[${safe}]`;
}

/**
 * Why `name` cannot name a module, or null when it can: a module name becomes a file name and an
 * import path, so it must be a plain VBA identifier (letters, digits and `_`, from a letter).
 */
export function moduleNameProblem(name: string): string | null {
	if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name) || name.length > 255) {
		return 'a module name must be a VBA identifier (a letter, then letters, digits or _)';
	}
	if (isVbaKeyword(name)) return 'a module name must not be a VBA keyword';
	return null;
}

/** Whether a name is the address of a cell, which Excel evaluates in brackets only (`[A1]`). */
export const isCellAddress = (name: string): boolean => /^[A-Za-z]{1,3}[1-9]\d{0,6}$/.test(name);
