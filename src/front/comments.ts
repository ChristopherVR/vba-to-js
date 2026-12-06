// The comments of one VBA module, handed out in source order so every comment reaches the output
// exactly once: those before a statement lead it, one on the statement's last line trails it, and
// whatever is left at the end of a body is written before its closing brace.
import type { Span, Trivia } from 'vba-interpreter/lang';

/** A comment as the output writes it: the text after `'` (or `Rem`), and where it was. */
export interface SourceComment {
	/** The text after the comment marker, as written (leading space kept). */
	readonly text: string;
	/** `rem` for a `Rem` comment. */
	readonly rem: boolean;
	readonly span: Span;
	/** True when code comes before it on its line (a trailing comment). */
	readonly trailing: boolean;
}

export class CommentIndex {
	private readonly comments: SourceComment[];
	private next = 0;

	constructor(
		trivia: readonly Trivia[],
		private readonly source: string,
	) {
		this.comments = trivia
			.filter((t) => t.kind === 'comment' || t.kind === 'rem')
			.map((t) => ({
				text: t.kind === 'rem' ? t.text.replace(/^rem/i, '') : t.text.replace(/^'/, ''),
				rem: t.kind === 'rem',
				span: t.span,
				trailing: this.codeBefore(t.span.start.offset),
			}))
			.sort((a, b) => a.span.start.offset - b.span.start.offset);
	}

	/** Whether anything but blanks precedes `offset` on its line. */
	private codeBefore(offset: number): boolean {
		const lineStart = this.source.lastIndexOf('\n', offset - 1) + 1;
		const before = this.source.slice(lineStart, offset).trim();
		// A comment after a lone line label or line number still leads the next statement.
		return before !== '' && !/^[\w]+:$/.test(before) && !/^\d+$/.test(before);
	}

	/** The comments that start before `offset` and were not handed out yet. */
	before(offset: number): SourceComment[] {
		const out: SourceComment[] = [];
		while (this.next < this.comments.length) {
			const c = this.comments[this.next] as SourceComment;
			if (c.span.start.offset >= offset) break;
			out.push(c);
			this.next++;
		}
		return out;
	}

	/** The next comment if it trails code on `line`. */
	trailingOn(line: number): SourceComment | undefined {
		const c = this.comments[this.next];
		if (c && c.trailing && c.span.start.line === line) {
			this.next++;
			return c;
		}
		return undefined;
	}

	/** Every comment not handed out yet. */
	rest(): SourceComment[] {
		return this.before(Number.POSITIVE_INFINITY);
	}

	/** Whether a blank line lies between two lines (exclusive). */
	blankBetween(afterLine: number, beforeLine: number): boolean {
		for (let line = afterLine + 1; line < beforeLine; line++) {
			if (this.lineText(line).trim() === '') return true;
		}
		return false;
	}

	private lines: string[] | undefined;

	private lineText(line: number): string {
		this.lines ??= this.source.split(/\r?\n/);
		return this.lines[line - 1] ?? '';
	}
}
