// A TypeScript pattern as VBScript.RegExp reads it: a named group is an ordinary one, `.` under the
// `s` flag is `[\s\S]`. What VBScript has no form for (lookbehind, `\p{..}`, code points) gives a reason.

export interface Pattern {
	readonly pattern: string;
	readonly flags: string;
	/** The name of each group, null for one without. */
	readonly groups: readonly (string | null)[];
}

const groupsOf = (source: string): (string | null)[] =>
	[...source.matchAll(/\\.|\[(?:\\.|[^\]\\])*\]|\((?!\?)|\(\?<([^=!>][^>]*)>/gsu)].flatMap((m) =>
		m[0].startsWith('(') ? [m[1] ?? null] : [],
	);

/** The pattern, or why VBScript.RegExp cannot do its work. */
export function vbPattern(source: string, flags: string): Pattern | string {
	if (/[yv]/.test(flags)) return `the ${/y/.test(flags) ? 'y' : 'v'} flag`;
	if (/\(\?<[=!]/.test(source)) return 'a lookbehind';
	if (/\(\?[a-z-]+[:)]/.test(source)) return 'flags inside the pattern';
	const groups = groupsOf(source);
	let refused = '';
	const pattern = source.replace(
		/\\k<([^>]+)>|\\u\{[^}]*\}|\\[pP]\{[^}]*\}|\\[^]|\[\^\]|\[\]|\[(?:\\[^]|[^\]\\])*\]|\(\?<[^>]+>|\./g,
		(part: string, name: string | undefined) => {
			if (name !== undefined) return `\\${groups.indexOf(name) + 1}`;
			if (/^\\u\{/.test(part)) refused ||= 'a code point (\\u{...})';
			if (/^\\[pP]\{/.test(part) || /^\[.*\\[pP]\{/s.test(part))
				refused ||= 'a Unicode property (\\p{...})';
			if (part === '\\/') return '/';
			if (part === '[^]') return '[\\s\\S]';
			if (part === '[]') return '(?!)';
			if (part.startsWith('(?<')) return '(';
			return part === '.' && flags.includes('s') ? '[\\s\\S]' : part;
		},
	);
	return refused || { pattern, flags: flags.replace(/[^gim]/g, ''), groups };
}
