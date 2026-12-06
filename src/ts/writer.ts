// Writes text line by line with tab indentation, recording the generated position of each mapped
// line so the printer can produce a source map.
import type { SourceAt } from './ast';
import { UnsafeOutputError } from './type-text';

/** One source map segment: a generated position (0-based) and the VBA position it came from. */
export interface Mapping {
	readonly line: number;
	readonly column: number;
	readonly source: SourceAt;
}

export class CodeWriter {
	private readonly lines: string[] = [];
	private depth = 0;
	readonly mappings: Mapping[] = [];

	indent(): void {
		this.depth++;
	}

	dedent(): void {
		this.depth--;
	}

	/** Writes one line at the current indentation, mapped to `at` when given. */
	line(text: string, at?: SourceAt): void {
		if (text === '') {
			// No blank line at the start, and never two in a row.
			if (this.lines.length > 0 && this.lines[this.lines.length - 1] !== '') this.lines.push('');
			return;
		}
		// Every line is one physical line: text that would start another one never gets through.
		if (/[\r\n\u2028\u2029]/.test(text)) throw new UnsafeOutputError('a line break in', text);
		const prefix = '\t'.repeat(this.depth);
		if (at) this.mappings.push({ line: this.lines.length, column: prefix.length, source: at });
		this.lines.push(prefix + text);
	}

	/** Drops a blank line just written (before a closing brace). */
	trimBlank(): void {
		if (this.lines[this.lines.length - 1] === '') this.lines.pop();
	}

	/** The text written, with a final newline. */
	text(): string {
		this.trimBlank();
		return `${this.lines.join('\n')}\n`;
	}
}
