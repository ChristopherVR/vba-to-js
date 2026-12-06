// The VBA text being written: lines at an indentation depth, at most one blank line in a row.
// A VBA comment that ends in ` _` continues onto the next line, so after one the writer puts a
// bare `'` line before any code: the comment swallows that line instead of the code.

/** A comment ending in a line continuation (` _`). */
const CONTINUES = /[ \t]_[ \t]*$/;

export class VbaWriter {
	private readonly out: string[] = [];
	private depth = 0;
	/** Set after a comment that continues onto the next line. */
	private open = false;

	constructor(
		private readonly unit: string,
		private readonly newline: string,
	) {}

	/** Writes one line at the current depth (a label or pragma line can ask for column 1). */
	line(text: string, atColumnOne = false): void {
		if (this.open && !text.trimStart().startsWith("'"))
			this.out.push(`${this.unit.repeat(this.depth)}'`);
		this.open = false;
		this.out.push(text === '' ? '' : (atColumnOne ? '' : this.unit.repeat(this.depth)) + text);
	}

	/** Writes a blank line, unless the last line is blank or nothing was written yet. */
	blank(): void {
		const last = this.out.at(-1);
		if (last === undefined || last === '') return;
		// A continued comment takes the blank line in, and ends there.
		this.out.push('');
		this.open = false;
	}

	/** Writes a `'` comment line. */
	comment(text: string): void {
		this.line(`'${text}`);
		this.open = CONTINUES.test(text);
	}

	/** Appends a `'` comment to the last line written. */
	appendComment(text: string): void {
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

	/** The text written, with a final line break and no trailing blank lines. */
	text(): string {
		while (this.out.at(-1) === '') this.out.pop();
		return this.out.join(this.newline) + this.newline;
	}
}
