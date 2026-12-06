// The VBA text being written: lines at an indentation depth, at most one blank line in a row.

export class VbaWriter {
	private readonly out: string[] = [];
	private depth = 0;

	constructor(
		private readonly unit: string,
		private readonly newline: string,
	) {}

	/** Writes one line at the current depth (a label or pragma line can ask for column 1). */
	line(text: string, atColumnOne = false): void {
		this.out.push(text === '' ? '' : (atColumnOne ? '' : this.unit.repeat(this.depth)) + text);
	}

	/** Writes a blank line, unless the last line is blank or nothing was written yet. */
	blank(): void {
		const last = this.out.at(-1);
		if (last !== undefined && last !== '') this.out.push('');
	}

	/** Appends a trailing comment to the last line written. */
	appendToLast(text: string): void {
		const i = this.out.length - 1;
		if (i >= 0) this.out[i] = `${this.out[i]} ${text}`;
		else this.out.push(text);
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
