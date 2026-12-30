// The comments of one VBA module, handed out in source order so every comment reaches the output
// exactly once: those before a statement lead it, one on the statement's last line trails it, and
// whatever is left at the end of a body is written before its closing brace.
//
// Conditional compilation goes with them: a `#If`, `#Else`, `#End If` or `#Const` line is a
// `// @vba` line where it stood, and each line that is not compiled a `// @vba:off` line, so that
// the VBA written from the translation has every branch again.
import type { ModuleNode, Span } from 'vba-interpreter/lang';
import { INACTIVE, PRAGMA } from '../bridge/names';

/** A comment as the output writes it: the text after `'` (or `Rem`), and where it was. */
export interface SourceComment {
	/** The text after the comment marker, as written (leading space kept). */
	readonly text: string;
	readonly span: Span;
	/** True when code comes before it on its line (a trailing comment). */
	readonly trailing: boolean;
	/** A line of conditional compilation, whose text is a marker and the line of VBA. */
	readonly verbatim?: boolean;
	/** What the line does to the number of open `#If` blocks. */
	readonly opens?: number;
}

/** A `#If` block, from its first line to its last. */
export interface Block {
	readonly from: number;
	readonly to: number;
}

export class CommentIndex {
	private readonly comments: SourceComment[];
	/** The outermost `#If` blocks and those inside them, in source order. */
	private readonly blocks: Block[] = [];
	private next = 0;
	private readonly lines: readonly { readonly text: string; readonly at: number }[];

	constructor(
		module: Pick<ModuleNode, 'trivia' | 'directives' | 'inactiveRanges'>,
		private readonly source: string,
	) {
		let at = 0;
		this.lines = source.split('\n').map((line) => {
			const from = at;
			at += line.length + 1;
			return { text: line.replace(/\r$/, ''), at: from };
		});
		const conditional = this.conditional(module);
		const covered = (offset: number): boolean =>
			conditional.some((c) => c.span.start.offset <= offset && offset <= c.span.end.offset);
		const written = module.trivia
			.filter((t) => t.kind === 'comment' || t.kind === 'rem')
			.filter((t) => conditional.length === 0 || !covered(t.span.start.offset))
			.map((t) => ({
				text: t.kind === 'rem' ? t.text.replace(/^rem/i, '') : t.text.replace(/^'/, ''),
				span: t.span,
				trailing: this.codeBefore(t.span.start.offset),
			}));
		this.comments = [...conditional, ...written].sort(
			(a, b) => a.span.start.offset - b.span.start.offset,
		);
	}

	/** The lines of conditional compilation: the directives, and what they leave out. */
	private conditional(
		module: Pick<ModuleNode, 'directives' | 'inactiveRanges'>,
	): SourceComment[] {
		const open: number[] = [];
		const directives = module.directives.flatMap((d) => {
			if (d.directive === 'If') open.push(d.span.start.offset);
			else if (d.directive === 'EndIf') {
				const from = open.pop();
				if (from !== undefined) this.blocks.push({ from, to: d.span.end.offset });
			}
			const opens = d.directive === 'If' ? 1 : d.directive === 'EndIf' ? -1 : 0;
			return this.whole(d.span, PRAGMA).map((c, i) => (i === 0 ? { ...c, opens } : c));
		});
		return [...directives, ...module.inactiveRanges.flatMap((r) => this.whole(r, INACTIVE))];
	}

	/** Every line a span touches, each as a line of verbatim VBA after `marker`. */
	private whole(span: Span, marker: string): SourceComment[] {
		const out: SourceComment[] = [];
		for (let line = span.start.line; line <= span.end.line; line++) {
			const { text, at } = this.lines[line - 1] ?? { text: '', at: span.end.offset };
			out.push({
				text: ` ${marker} ${text}`.trimEnd(),
				span: {
					start: { offset: at, line, column: 1 },
					end: { offset: at + text.length, line, column: text.length + 1 },
				},
				trailing: false,
				verbatim: true,
			});
		}
		return out;
	}

	/**
	 * Makes ordinary comments of the `#If` blocks around `offset` that begin after `after`: what
	 * they hold is written elsewhere, so their lines would no longer be around it.
	 */
	settle(offset: number, after: number): void {
		this.comment(this.blocks.filter((b) => b.from > after && b.from < offset && offset < b.to));
	}

	/** The same for the blocks around one of two places and not the other. */
	settleBetween(one: number, other: number): void {
		const holds = (b: Block, offset: number): boolean => b.from < offset && offset < b.to;
		this.comment(this.blocks.filter((b) => holds(b, one) !== holds(b, other)));
	}

	/** Makes ordinary comments of the lines of `#If` blocks. */
	private comment(around: readonly Block[]): void {
		if (around.length === 0) return;
		const from = Math.min(...around.map((b) => b.from));
		const to = Math.max(...around.map((b) => b.to));
		this.comments.forEach((c, i) => {
			if (!c.verbatim || c.span.end.offset < from || c.span.start.offset > to) return;
			const text = c.text.replace(new RegExp(`^ (?:${INACTIVE}|${PRAGMA})(?= |$)`), '');
			this.comments[i] = { text, span: c.span, trailing: false };
		});
	}

	/** Whether conditional compilation has a line between two offsets. */
	isConditional(from: number, to: number): boolean {
		return this.comments.some(
			(c) => c.verbatim && c.span.start.offset >= from && c.span.end.offset <= to,
		);
	}

	/** Takes the lines of conditional compilation between two offsets out, to be written elsewhere. */
	take({ from, to }: Block): SourceComment[] {
		const taken: SourceComment[] = [];
		for (let i = this.next; i < this.comments.length;) {
			const c = this.comments[i] as SourceComment;
			if (c.verbatim && c.span.end.offset >= from && c.span.start.offset <= to)
				taken.push(...this.comments.splice(i, 1));
			else i++;
		}
		return taken;
	}

	/** The `#If` blocks that are not inside another. */
	get outermost(): readonly Block[] {
		return this.blocks.filter((b) => !this.blocks.some((o) => o.from < b.from && b.to < o.to));
	}

	/**
	 * The lines right after a declaration that end `#If` blocks opened before it, when they come
	 * before `limit`: they belong to it, not to what is declared next.
	 */
	closing(limit: number): SourceComment[] {
		let depth = 0;
		let count = 0;
		for (let i = this.next; i < this.comments.length; i++) {
			const c = this.comments[i] as SourceComment;
			if (!c.verbatim || c.span.start.offset >= limit) break;
			depth += c.opens ?? 0;
			if (depth < 0) {
				count = i - this.next + 1;
				depth = 0;
			}
		}
		const out = this.comments.slice(this.next, this.next + count);
		this.next += count;
		return out;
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

	/** The next comment if it trails code before `offset`: a block's header, before its first statement. */
	heading(offset: number): SourceComment | undefined {
		const c = this.comments[this.next];
		if (!c?.trailing || c.span.start.offset >= offset) return undefined;
		this.next++;
		return c;
	}

	/**
	 * Where the `Else` (or `Case Else`) line between two offsets starts, or `to` without one: the
	 * tree has no place for the word, and the comments before it belong to the branch before.
	 */
	elseBefore(from: number, to: number): number {
		let start = this.source.indexOf('\n', from) + 1;
		while (start > 0 && start < to) {
			const at = start;
			const end = this.source.indexOf('\n', at);
			const line = this.source.slice(at, end < 0 ? undefined : end);
			const isElse = /^\s*(?:\d+\s+)?(?:Case\s+)?Else\b/i.test(line);
			if (isElse && !this.comments.some((c) => c.span.start.offset <= at && c.span.end.offset > at))
				return at;
			start = end + 1;
		}
		return to;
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

	private lineText(line: number): string {
		return this.lines[line - 1]?.text ?? '';
	}
}
