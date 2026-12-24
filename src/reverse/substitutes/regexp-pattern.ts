// A TypeScript pattern for VBA. VBScript.RegExp takes most of them: a named group is an ordinary one
// there, and `.` under the `s` flag is `[\s\S]`. What it would do differently goes to the support
// module's own matcher, which reads the pattern as it is; a class with sets in it (the v flag)
// becomes a property of a name of its own, whose characters the translator works out.
import { sameName, shapeOf } from './regexp-syntax';
import { rangesOf } from './regexp-unicode';

export interface Pattern {
	/** The pattern and flags for VBScript.RegExp. */
	readonly pattern: string;
	readonly flags: string;
	/** The name of each group, null for one without. */
	readonly groups: readonly (string | null)[];
	/** The numbers of the groups that may have no part in a match. */
	readonly loose: readonly number[];
	/** Why the pattern needs the support module's matcher; null when VBScript.RegExp will do. */
	readonly beyond: string | null;
}

const PARTS = /\\k<([^>]+)>|\\[^]|\[\^\]|\[\]|\[(?:\\[^]|[^\]\\])*\]|\(\?<(?![=!])[^>]+>|\./g;

/** The pattern, or why it is none. */
export function patternOf(source: string, flags: string): Pattern | string {
	try {
		new RegExp(source, flags);
	} catch (e) {
		return e instanceof Error ? e.message : String(e);
	}
	const { groups, loose, beyond } = shapeOf(source);
	const pattern = source.replace(PARTS, (part: string, name: string | undefined) => {
		if (name !== undefined) return groups.includes(name) ? `\\${groups.indexOf(name) + 1}` : part;
		if (part === '\\/') return '/';
		if (part === '[^]') return '[\\s\\S]';
		if (part === '[]') return '(?!)';
		if (part.startsWith('(?<')) return '(';
		return part === '.' && flags.includes('s') ? '[\\s\\S]' : part;
	});
	return {
		pattern,
		flags: flags.replace(/[^gim]/g, ''),
		groups,
		loose,
		beyond: beyondFlags(flags) ?? beyond ?? (flags.includes('u') ? beyondUnicode(source) : null),
	};
}

export function beyondFlags(flags: string): string | null {
	const found = /[yvd]/.exec(flags);
	return found ? `the ${found[0]} flag` : null;
}

/** Whether a pattern with the u flag can take half of a character VBA has in two parts. */
function beyondUnicode(source: string): string | null {
	if (/\\u\{/.test(source)) return 'a code point (\\u{...})';
	if (/\\[pP]\{/.test(source)) return 'a Unicode property (\\p{...})';
	// eslint-disable-next-line no-control-regex
	return /\\[DSW]|\[\^|\.|\\u|[^\0-\x7f]/.test(source.replace(/\\[.\\]/g, ''))
		? 'the u flag, which takes characters VBA has in two parts as one'
		: null;
}

/** A pattern for the support module's matcher, with the characters of each property in it. */
export function matcherPattern(
	source: string,
	flags: string,
	properties: Map<string, string>,
): { readonly pattern: string } | string {
	if (/\\k</.test(source) && sameName(shapeOf(source).groups))
		return 'a reference to a name that two groups have';
	if (!/[uv]/.test(flags)) return { pattern: source };
	const mode = flags.includes('v') ? 'v' : 'u';
	let refused = '';
	let pattern = source;
	if (mode === 'v') {
		if (/\\p\{(?:Basic_Emoji|Emoji_Keycap_Sequence|RGI_\w+)\}/.test(source))
			return 'a property whose items are several characters long';
		pattern = withoutSets(source, (cls) => {
			for (const [, text] of cls.matchAll(/\\q\{([^}]*)\}/g))
				if (text?.split('|').some((t) => [...t.replace(/\\/g, '')].length !== 1))
					refused = 'a class with text of several characters (\\q{...})';
			const ranges = rangesOf(cls, 'v');
			if (ranges === null) return cls;
			const name =
				[...properties].find(([k, v]) => k.startsWith('Set') && v === ranges)?.[0] ??
				`Set${properties.size + 1}`;
			properties.set(name, ranges);
			return `\\p{${name}}`;
		});
	}
	if (refused) return refused;
	for (const [, name] of pattern.matchAll(/(?<=(?<!\\)(?:\\\\)*)\\[pP]\{([^}]+)\}/g)) {
		if (!name || properties.has(name)) continue;
		const ranges = rangesOf(`\\p{${name}}`, 'u');
		if (ranges === null) return `the property ${name}`;
		properties.set(name, ranges);
	}
	return { pattern };
}

/** The pattern with each class that has sets in it (`[\p{L}--[a-z]]`) written another way. */
function withoutSets(source: string, write: (cls: string) => string): string {
	let out = '';
	for (let i = 0; i < source.length; i++) {
		const c = source[i] as string;
		if (c === '\\') {
			out += source.slice(i, i + 2);
			i++;
			continue;
		}
		if (c !== '[') {
			out += c;
			continue;
		}
		let depth = 0;
		let end = i;
		for (; end < source.length; end++) {
			if (source[end] === '\\') end++;
			else if (source[end] === '[') depth++;
			else if (source[end] === ']' && --depth === 0) break;
		}
		const cls = source.slice(i, end + 1);
		out += /[[]|--|&&|\\q\{/.test(cls.slice(1)) ? write(cls) : cls;
		i = end;
	}
	return out;
}

/** A pattern in the characters a module's file holds on any system: others are `\u` escapes. */
export function asciiPattern(pattern: string, codePoints: boolean): string {
	const all = codePoints ? /\(\?<[^>]+>|\\k<[^>]+>|[^\0-~]/gu : /\(\?<[^>]+>|\\k<[^>]+>|[^\0-~]/g;
	return pattern.replace(all, (c) => {
		if (c.length > 2) return c;
		const code = c.codePointAt(0) as number;
		const hex = code.toString(16).padStart(4, '0');
		return code > 0xffff ? `\\u{${hex}}` : `\\u${hex}`;
	});
}

/**
 * A replacement text for VBScript.RegExp, which has `$1` and `$&` but no `$<name>`, and reads `$_`
 * and `$+`, which are plain text in TypeScript; null when a name cannot be told.
 */
export function vbReplacement(
	template: string,
	groups: readonly (string | null)[] | undefined,
): string | null {
	let known = true;
	const text = template.replace(
		/\$(?:([$&`'\d])|<([^>]*)>(\d?)|([_+]))/g,
		(all: string, _own?: string, name?: string, next?: string, plain?: string) => {
			if (plain !== undefined) return `$$${plain}`;
			if (name === undefined) return all;
			if (!groups) known = false;
			if (!groups?.some((g) => g !== null)) return all;
			const n = groups.indexOf(name) + 1;
			return n < 1 ? (next ?? '') : `$${next ? String(n).padStart(2, '0') : n}${next ?? ''}`;
		},
	);
	return known ? text : null;
}
