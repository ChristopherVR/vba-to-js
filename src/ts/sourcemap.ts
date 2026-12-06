// Encodes the printer's mappings as a version 3 source map (line-level: each mapped statement
// points at the VBA line and column it came from).
import type { Mapping } from './writer';

/** A version 3 source map. */
export interface SourceMapV3 {
	readonly version: 3;
	readonly file: string;
	readonly sources: readonly string[];
	readonly names: readonly string[];
	readonly mappings: string;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** One base64 VLQ number. */
function vlq(n: number): string {
	let v = n < 0 ? (-n << 1) | 1 : n << 1;
	let out = '';
	do {
		let digit = v & 31;
		v >>>= 5;
		if (v > 0) digit |= 32;
		out += B64[digit];
	} while (v > 0);
	return out;
}

export function encodeSourceMap(
	mappings: readonly Mapping[],
	file: string,
	source: string,
): SourceMapV3 {
	const byLine = new Map<number, Mapping[]>();
	let last = -1;
	for (const m of mappings) {
		byLine.set(m.line, [...(byLine.get(m.line) ?? []), m]);
		last = Math.max(last, m.line);
	}
	let prevSourceLine = 0;
	let prevSourceColumn = 0;
	const lines: string[] = [];
	for (let line = 0; line <= last; line++) {
		let prevColumn = 0;
		const segments = (byLine.get(line) ?? []).map((m) => {
			const seg =
				vlq(m.column - prevColumn) +
				vlq(0) +
				vlq(m.source.line - 1 - prevSourceLine) +
				vlq(m.source.column - 1 - prevSourceColumn);
			prevColumn = m.column;
			prevSourceLine = m.source.line - 1;
			prevSourceColumn = m.source.column - 1;
			return seg;
		});
		lines.push(segments.join(','));
	}
	return { version: 3, file, sources: [source], names: [], mappings: lines.join(';') };
}
