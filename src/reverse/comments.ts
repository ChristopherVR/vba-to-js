// Comments and blank lines on the way back. The writer walks the tree in source order and asks
// the cursor for the comments before each node (`' text` lines, or the VBA line a `// @vba`
// pragma carries) and for the comment trailing on the node's last line. Blank lines between
// nodes are kept, one per run.
import type * as B from '@babel/types';
import { FRIEND_MARKER, INACTIVE, PRAGMA } from '../bridge/names';

/** A comment as VBA: a `'` comment, or a pragma's verbatim VBA line. */
export interface VbaComment {
	/**
	 * `comment`: write `'` + text; `pragma`: write text as a line of VBA; `conditional`: a line of
	 * conditional compilation, or one that it leaves out, written with the indentation it had.
	 */
	readonly kind: 'comment' | 'pragma' | 'conditional';
	readonly text: string;
	/** The first and last source line of the TypeScript comment. */
	readonly line: number;
	readonly endLine: number;
}

const INACTIVE_PREFIX = new RegExp(`^ ?${INACTIVE}(?: |$)`);
const PRAGMA_PREFIX = new RegExp(`^ ?${PRAGMA}(?: |$)`);

/** A TypeScript comment as VBA comments (a block comment gives one per line). */
export function vbaComments(c: B.Comment): VbaComment[] {
	const line = c.loc?.start.line ?? 0;
	const endLine = c.loc?.end.line ?? line;
	if (c.type === 'CommentLine') {
		if (c.value.trim() === FRIEND_MARKER) return [];
		if (PRAGMA_PREFIX.test(c.value)) {
			const text = c.value.replace(PRAGMA_PREFIX, '');
			return [{ kind: /^\s*#/.test(text) ? 'conditional' : 'pragma', text, line, endLine }];
		}
		if (INACTIVE_PREFIX.test(c.value))
			return [{ kind: 'conditional', text: c.value.replace(INACTIVE_PREFIX, ''), line, endLine }];
		return [{ kind: 'comment', text: c.value, line, endLine }];
	}
	// `/* a */` and `/** a\n * b */`: one VBA comment per line, without the stars.
	return c.value
		.split(/\r\n|\r|\n/)
		.map((l) => l.replace(/^\s*\*?/, '').replace(/^\*$/, ''))
		.filter((l, i, all) => l.trim() !== '' || (i > 0 && i < all.length - 1))
		.map((text) => ({ kind: 'comment' as const, text: ` ${text.trim()}`, line, endLine }));
}

export class CommentCursor {
	private next = 0;
	/** The last source line written (code or comment), for blank-line detection. */
	private lastLine = 0;

	constructor(
		private readonly comments: readonly B.Comment[],
		private readonly lines: readonly string[],
	) {}

	/** Remembers the place; the function given back returns to it. */
	mark(): () => void {
		const { next, lastLine } = this;
		return () => {
			this.next = next;
			this.lastLine = lastLine;
		};
	}

	/** Goes back to the comments after `line`; the function given back returns to this place. */
	from(line: number): () => void {
		const back = this.mark();
		const at = this.comments.findIndex((c) => (c.loc?.start.line ?? 0) >= line);
		this.next = at < 0 ? this.comments.length : at;
		this.lastLine = line;
		return back;
	}

	/** Comments that end before `line`, not yet taken. */
	before(line: number): VbaComment[] {
		const out: VbaComment[] = [];
		while (this.next < this.comments.length) {
			const c = this.comments[this.next] as B.Comment;
			if ((c.loc?.end.line ?? 0) >= line) break;
			this.next++;
			out.push(...vbaComments(c));
		}
		return out;
	}

	/** The comment on `line` after the code there, if any (taken). */
	trailing(line: number): VbaComment | null {
		const c = this.comments[this.next];
		if (!c || c.loc?.start.line !== line) return null;
		const before = (this.lines[line - 1] ?? '').slice(0, c.loc.start.column);
		if (before.trim() === '') return null;
		this.next++;
		return vbaComments(c)[0] ?? null;
	}

	/** The comment trailing on `line`, without taking it. */
	peekTrailing(line: number): VbaComment | null {
		const at = this.next;
		const c = this.trailing(line);
		this.next = at;
		return c;
	}

	/** The next comment not yet taken, without taking it. */
	peek(): VbaComment | null {
		const c = this.comments[this.next];
		return c ? (vbaComments(c)[0] ?? null) : null;
	}

	/** Comments that start inside `[line, endLine]` and were not taken (dropped code's comments). */
	within(endLine: number): VbaComment[] {
		const out: VbaComment[] = [];
		while (this.next < this.comments.length) {
			const c = this.comments[this.next] as B.Comment;
			if ((c.loc?.start.line ?? 0) > endLine) break;
			this.next++;
			out.push(...vbaComments(c));
		}
		return out;
	}

	/** Every comment not yet taken. */
	rest(): VbaComment[] {
		return this.before(Number.MAX_SAFE_INTEGER);
	}

	/** Whether a blank source line separates what was last written from `line`. */
	blankBefore(line: number): boolean {
		for (let l = Math.max(this.lastLine + 1, 1); l < line; l++) {
			if ((this.lines[l - 1] ?? '').trim() === '') return this.lastLine > 0;
		}
		return false;
	}

	/** Records that everything up to `line` has been written. */
	reached(line: number): void {
		if (line > this.lastLine) this.lastLine = line;
	}
}
