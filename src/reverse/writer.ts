// The VBA text being written: lines at an indentation depth, at most one blank line in a row.
// A VBA comment that ends in ` _` continues onto the next line, so after one the writer puts a
// bare `'` line before any code: the comment swallows that line instead of the code.
//
// Lines can also be captured instead of written (`capture`): a substitute that needs statements
// before the one being written (a temporary for `a ?? b`, the loop of `xs.map(...)`) writes them
// with the same writers, and the statement writer puts them out, at its own depth, first.
import { legalStart } from './statement-starts';

/** A comment ending in a line continuation (` _`). */
const CONTINUES = /[ \t]_[ \t]*$/;
/** What cannot share a line: the parts of an `If` block, labels and conditional compilation. */
const OWN_LINE = /^(?:#|End If\b|Else\b|ElseIf\b|If\b|\w+:$|\d+\s)/i;
/** The longest line this puts together. */
const MAX_LINE = 900;
const LINE_BREAK = /[\r\n\u0085\u2028\u2029]/;

export class InvalidVbaOutput extends Error {}

/** A line kept for later: its depth relative to where the capture began. */
export interface CapturedLine {
	readonly depth: number;
	readonly text: string;
	readonly atColumnOne: boolean;
	readonly conditional?: boolean;
}

export class VbaWriter {
	private readonly out: string[] = [];
	/** The lines of conditional compilation, by their place in `out`. */
	private readonly conditions = new Set<number>();
	private depth = 0;
	/** Set after a comment that continues onto the next line. */
	private open = false;
	/** Where the comment begins in each line of `out` that ends in one. */
	private readonly remarks = new Map<number, number>();
	/** The captures in progress, innermost last. */
	private readonly captures: { lines: CapturedLine[]; base: number }[] = [];

	constructor(
		private readonly unit: string,
		private readonly newline: string,
	) {}

	/** What a line becomes before it is written. */
	rewrite: (line: string) => string = (line) => line;

	/** Writes one line at the current depth (a label or pragma line can ask for column 1). */
	line(written: string, atColumnOne = false): void {
		const text = atColumnOne ? written : legalStart(this.rewrite(written));
		if (LINE_BREAK.test(text)) throw new InvalidVbaOutput('a generated line contains a line break');
		const capture = this.captures.at(-1);
		if (capture) {
			capture.lines.push({ depth: this.depth - capture.base, text, atColumnOne });
			return;
		}
		if (this.open && !text.trimStart().startsWith("'"))
			this.out.push(`${this.unit.repeat(this.depth)}'`);
		this.open = text.trimStart().startsWith("'") && CONTINUES.test(text);
		this.out.push(text === '' ? '' : (atColumnOne ? '' : this.unit.repeat(this.depth)) + text);
	}

	/** Writes a line of conditional compilation, or one that it leaves out, as it was. */
	conditional(text: string): void {
		const capture = this.captures.at(-1);
		if (capture) {
			capture.lines.push({ depth: 0, text, atColumnOne: true, conditional: true });
			return;
		}
		this.line(text, true);
		this.conditions.add(this.out.length - 1);
		this.open = false;
	}

	/** The outermost `#If` blocks (and the lines between them), each as the places of its lines. */
	conditionalBlocks(): number[][] {
		const blocks: number[][] = [];
		let depth = 0;
		for (const i of this.conditions) {
			const line = (this.out[i] ?? '').trim();
			if (depth === 0) blocks.push([]);
			blocks.at(-1)?.push(i);
			if (/^#If\b/i.test(line)) depth++;
			else if (/^#End\s*If\b/i.test(line) && depth > 0) depth--;
		}
		return blocks;
	}

	/** Writes a blank line, unless the last line is blank or nothing was written yet. */
	blank(): void {
		if (this.captures.length > 0) return;
		const last = this.out.at(-1);
		if (last === undefined || last === '') return;
		// A continued comment takes the blank line in, and ends there.
		this.out.push('');
		this.open = false;
	}

	/** Writes a `'` comment line. */
	comment(text: string): void {
		this.line(`'${text.replace(/[\r\n\u0085\u2028\u2029]/g, ' ')}`);
	}

	/** Appends a `'` comment to the last line written. */
	appendComment(text: string): void {
		text = text.replace(/[\r\n\u0085\u2028\u2029]/g, ' ');
		const capture = this.captures.at(-1);
		if (capture) {
			capture.lines.push({
				depth: this.depth - capture.base,
				text: `'${text}`,
				atColumnOne: false,
			});
			return;
		}
		const i = this.out.length - 1;
		if (i >= 0) {
			if (!this.remarks.has(i)) this.remarks.set(i, (this.out[i] ?? '').length);
			this.out[i] = `${this.out[i]} '${text}`;
		} else this.out.push(`'${text}`);
		this.open = CONTINUES.test(text);
	}

	/** The place of the line written last, for `fold`. */
	get last(): number {
		return (this.captures.at(-1)?.lines ?? this.out).length - 1;
	}

	/**
	 * Writes the lines from `from` on as one (`For i = 1 To 3: c.Add i: Next`), their comments before
	 * it. False when they cannot stand on one line.
	 */
	fold(from: number): boolean {
		const capture = this.captures.at(-1);
		const code: string[] = [];
		const notes: string[] = [];
		const lines = capture ? capture.lines.slice(from).map((l) => l.text) : this.out.slice(from);
		lines.forEach((line, i) => {
			const cut = capture ? undefined : this.remarks.get(from + i);
			const text = line.slice(0, cut).trim();
			if (text.startsWith("'")) notes.push(text);
			else if (text) code.push(text);
			if (cut !== undefined) notes.push(line.slice(cut).trim());
		});
		if (code.some((line) => OWN_LINE.test(line)) || notes.some((n) => CONTINUES.test(n)))
			return false;
		// (A line of VBA ends at 1023 characters, and continues on 24 more.)
		if (code.length > 24 && code.join(': ').length > MAX_LINE) return false;
		const text = code.join(code.join(': ').length > MAX_LINE ? ': _\n' : ': ');
		const parts = [...notes, ...text.split('\n')];
		const first = capture?.lines[from];
		if (capture) {
			const depth = first?.depth ?? 0;
			capture.lines.splice(from);
			capture.lines.push(...parts.map((t) => ({ depth, text: t, atColumnOne: false })));
			return true;
		}
		for (const i of this.remarks.keys()) if (i >= from) this.remarks.delete(i);
		const indent = /^\s*/.exec(this.out[from] ?? '')?.[0] ?? '';
		this.out.splice(from);
		this.out.push(...parts.map((t) => indent + t));
		this.open = false;
		return true;
	}

	indent(): void {
		this.depth++;
	}

	dedent(): void {
		if (this.depth > 0) this.depth--;
	}

	/** Runs `body` one level deeper. */
	nested(body: () => void): void {
		this.indent();
		try {
			body();
		} finally {
			this.dedent();
		}
	}

	/** Runs `body` and gives back the lines it wrote instead of writing them. */
	capture(body: () => void): CapturedLine[] {
		const frame = { lines: [] as CapturedLine[], base: this.depth };
		this.captures.push(frame);
		try {
			body();
		} finally {
			this.captures.pop();
		}
		return frame.lines;
	}

	/** Writes captured lines at the current depth. */
	replay(lines: readonly CapturedLine[]): void {
		const base = this.depth;
		try {
			for (const l of lines) {
				this.depth = base + l.depth;
				if (l.conditional) this.conditional(l.text);
				else this.line(l.text, l.atColumnOne);
			}
		} finally {
			this.depth = base;
		}
	}

	/**
	 * The text written, with a final line break and no trailing blank lines; the lines at the places
	 * `settled` are comments.
	 */
	text(settled: readonly number[] = []): string {
		while (this.out.at(-1) === '') this.out.pop();
		const out = [...this.out];
		for (const i of settled) out[i] = `' ${out[i] ?? ''}`.trimEnd();
		return out.join(this.newline) + this.newline;
	}
}
