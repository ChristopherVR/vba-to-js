// The VBA text being written: lines at an indentation depth, at most one blank line in a row.
// A VBA comment that ends in ` _` continues onto the next line, so after one the writer puts a
// bare `'` line before any code: the comment swallows that line instead of the code.
//
// Lines can also be captured instead of written (`capture`): a substitute that needs statements
// before the one being written (a temporary for `a ?? b`, the loop of `xs.map(...)`) writes them
// with the same writers, and the statement writer puts them out, at its own depth, first.

/** A comment ending in a line continuation (` _`). */
const CONTINUES = /[ \t]_[ \t]*$/;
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
	/** The captures in progress, innermost last. */
	private readonly captures: { lines: CapturedLine[]; base: number }[] = [];

	constructor(
		private readonly unit: string,
		private readonly newline: string,
	) {}

	/** Writes one line at the current depth (a label or pragma line can ask for column 1). */
	line(text: string, atColumnOne = false): void {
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
		if (i >= 0) this.out[i] = `${this.out[i]} '${text}`;
		else this.out.push(`'${text}`);
		this.open = CONTINUES.test(text);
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
