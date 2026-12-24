// What a pattern has in it: its groups, and what VBScript.RegExp would do differently. That object
// has no lookbehind, named groups, code points or properties, keeps what a group matched in an
// earlier turn of a loop (TypeScript forgets it), and fails where a group that matched nothing is
// referred to (TypeScript takes the empty text).

export interface PatternShape {
	/** The name of each group, null for one without. */
	readonly groups: readonly (string | null)[];
	/** The numbers of the groups that may have no part in a match. */
	readonly loose: readonly number[];
	/** Why VBScript.RegExp would not do as TypeScript does; null when it does. */
	readonly beyond: string | null;
}

/** What a part of a pattern can do. */
interface Part {
	/** Whether it can match the empty text. */
	readonly empty: boolean;
	/** The groups in it. */
	readonly groups: readonly number[];
	/** Those that may have no part in a match of it. */
	readonly loose: readonly number[];
}

const NOTHING: Part = { empty: true, groups: [], loose: [] };
const ONE: Part = { empty: false, groups: [], loose: [] };

/** `*`, `+`, `?`, `{2}`, `{2,}` or `{2,5}`, without the `?` of a lazy one. */
const COUNT = /^(?:[*+?]|\{(\d+)(?:(,)(\d*))?\})\??/;

/** Whether two groups have one name (`(?<y>a)|(?<y>b)`). */
export const sameName = (groups: readonly (string | null)[]): boolean => {
	const names = groups.filter((g) => g !== null);
	return new Set(names).size < names.length;
};

class Reader {
	private at = 0;
	readonly groups: (string | null)[] = [];
	private readonly closed = new Set<number>();
	/** Groups that were referred to, and whether they were closed by then. */
	private readonly references: { group: number | string; closed: boolean }[] = [];
	beyond: string | null = null;

	constructor(private readonly source: string) {}

	read(): PatternShape {
		const { loose } = this.choices();
		if (sameName(this.groups)) this.note('two groups of one name');
		for (const { group, closed } of this.references) {
			const n = typeof group === 'number' ? group : this.groups.indexOf(group) + 1;
			if (n < 1 || n > this.groups.length) continue;
			if (!closed || !this.closed.has(n) || loose.includes(n))
				this.note('a reference to a group that may have matched nothing');
		}
		return { groups: this.groups, loose, beyond: this.beyond };
	}

	private note(why: string): void {
		this.beyond ??= why;
	}

	private take(text: string): boolean {
		if (!this.source.startsWith(text, this.at)) return false;
		this.at += text.length;
		return true;
	}

	private choices(): Part {
		const parts: Part[] = [];
		do {
			let empty = true;
			const groups: number[] = [];
			const loose: number[] = [];
			while (this.at < this.source.length && !/[|)]/.test(this.source[this.at] as string)) {
				const p = this.term();
				empty &&= p.empty;
				groups.push(...p.groups);
				loose.push(...p.loose);
			}
			parts.push({ empty, groups, loose });
		} while (this.take('|'));
		const groups = parts.flatMap((p) => p.groups);
		return {
			empty: parts.some((p) => p.empty),
			groups,
			loose: parts.length > 1 ? groups : parts.flatMap((p) => p.loose),
		};
	}

	private term(): Part {
		const part = this.atom();
		const count = COUNT.exec(this.source.slice(this.at));
		if (!count) return part;
		this.at += count[0].length;
		const [text, low, comma, high] = count;
		const optional = /^[*?]/.test(text) || low === '0';
		const repeats = /^[*+]/.test(text) || comma !== undefined || Number(low) > 1;
		if (repeats && high !== '1') {
			if (part.loose.length) this.note('a group that a later turn of a loop may leave out');
			if (part.empty && part.groups.length)
				this.note('a loop over a group that can match the empty text');
			else if (part.empty) this.note('a loop over what can match the empty text');
		}
		return optional ? { empty: true, groups: part.groups, loose: part.groups } : part;
	}

	private atom(): Part {
		if (this.take('^') || this.take('$')) return NOTHING;
		if (this.take('(')) return this.group();
		if (this.take('[')) {
			while (this.at < this.source.length && !this.take(']')) {
				this.take('\\');
				this.at++;
			}
			return ONE;
		}
		if (this.take('\\')) return this.escape();
		this.at++;
		return ONE;
	}

	private escape(): Part {
		const rest = this.source.slice(this.at);
		const named = /^k<([^>]+)>/.exec(rest);
		const numbered = /^[1-9]\d*/.exec(rest);
		if (named || numbered) {
			this.at += (named ?? numbered)?.[0].length ?? 0;
			const group = named ? (named[1] as string) : Number(numbered?.[0]);
			const n = typeof group === 'number' ? group : this.groups.indexOf(group) + 1;
			this.references.push({ group, closed: this.closed.has(n) });
			return NOTHING;
		}
		this.at++;
		return /^[bB]/.test(rest) ? NOTHING : ONE;
	}

	private group(): Part {
		const inner = (then: (p: Part) => Part): Part => {
			const p = this.choices();
			this.take(')');
			return then(p);
		};
		const look = (p: Part): Part => ({ ...p, empty: true });
		if (this.take('?:')) return inner((p) => p);
		if (this.take('?=')) return inner(look);
		if (this.take('?!')) {
			return inner((p) => {
				if (p.groups.length) this.note('a group inside a negative lookahead');
				return { ...p, empty: true, loose: p.groups };
			});
		}
		if (this.take('?<=') || this.take('?<!')) {
			this.note('a lookbehind');
			return inner(look);
		}
		const name = /^\?<([^>]+)>/.exec(this.source.slice(this.at));
		if (name) this.at += name[0].length;
		else if (this.source[this.at] === '?') {
			this.note('flags inside the pattern');
			this.at = this.source.indexOf(':', this.at) + 1;
			return inner((p) => p);
		}
		const n = this.groups.push(name?.[1] ?? null);
		return inner((p) => {
			this.closed.add(n);
			return { ...p, groups: [n, ...p.groups] };
		});
	}
}

export const shapeOf = (source: string): PatternShape => new Reader(source).read();
