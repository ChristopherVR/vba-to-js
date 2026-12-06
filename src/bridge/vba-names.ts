// The gate for names written as VBA. A plain name is written as it is; a name VBA reads as a
// keyword (`End`, `Rem`) or that holds other characters (`a b`) is bracketed (`[a b]`); a name a
// bracket cannot hold (one with `]` or a line break) has those characters replaced, and
// `vbaNameProblem` says so for a diagnostic. Nothing from a TypeScript name reaches VBA unbracketed
// unless it is a plain identifier.

/**
 * Words that start a statement or act as an operator, so a variable spelled the same is misread
 * (`Rem = 5` is a comment, `End = 4` ends the program). Library functions are not listed: their
 * names are written bare where they are called.
 */
const VBA_KEYWORDS: ReadonlySet<string> = new Set(
	(
		'addressof and as attribute byref byval call case close const declare defbool defbyte defcur ' +
		'defdate defdbl defdec defint deflng deflnglng deflngptr defobj defsng defstr defvar dim do each ' +
		'else elseif empty end endif enum eqv erase event exit false for friend function get global ' +
		'gosub goto if imp implements in is let lib like lock loop lset me mod new next not nothing ' +
		'null on open option optional or paramarray preserve print private property ptrsafe public put ' +
		'raiseevent redim rem resume return rset select set static step stop sub then to true type ' +
		'typeof unlock until wend while with withevents write xor'
	).split(' '),
);

const PLAIN = /^[A-Za-z][A-Za-z0-9_]*$/;

/** Characters a bracketed name cannot hold: `]`, line breaks and other control characters. */
const UNBRACKETABLE = /[\]\u0000-\u001f\u007f\u2028\u2029]/gu;

/** Why `name` cannot be written as VBA as it is, or null when it can (bracketed or not). */
export function vbaNameProblem(name: string): string | null {
	if (name === '') return 'an empty name';
	UNBRACKETABLE.lastIndex = 0;
	if (UNBRACKETABLE.test(name)) return 'a name with `]` or a line break, which VBA cannot hold';
	return null;
}

/** Whether VBA reads `name` as a keyword rather than a name. */
export const isVbaKeyword = (name: string): boolean => VBA_KEYWORDS.has(name.toLowerCase());

/**
 * A name as VBA text: plain names as they are, keywords and other characters bracketed, and
 * characters no bracket may hold replaced with `_` (see {@link vbaNameProblem}). `member` is for
 * the part after a dot, where keywords are names (`.End`, `.Print`).
 */
export function vbaName(name: string, member = false): string {
	if (PLAIN.test(name) && (member || !isVbaKeyword(name))) return name;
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
	return null;
}
