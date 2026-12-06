// An indenting text buffer for the emitter.
export class CodeWriter {
	private readonly lines: string[] = [];
	private depth = 0;

	/** Writes one line at the current indentation. */
	line(text: string): this {
		this.lines.push(text === '' ? '' : '\t'.repeat(this.depth) + text);
		return this;
	}

	/** Writes `open`, runs `body` one level deeper, then writes `close`. */
	block(open: string, body: () => void, close = '}'): this {
		this.line(open);
		this.depth++;
		try {
			body();
		} finally {
			this.depth--;
		}
		return this.line(close);
	}

	indent(): this {
		this.depth++;
		return this;
	}

	dedent(): this {
		if (this.depth === 0) throw new Error('CodeWriter: dedent below zero');
		this.depth--;
		return this;
	}

	toString(): string {
		return `${this.lines.join('\n')}\n`;
	}
}
