// Lines that are too long for VBA. A line of a module ends at 1023 characters; a statement goes on
// over at most 24 more after ` _`. A statement is broken behind a comma or before an operator, and a
// text that is too long by itself is two with `&` between them.

/** The longest line VBA takes. */
const LIMIT = 1023;
/** Where this breaks one: an editor that indents it still has room. */
const WIDTH = 900;
const CONTINUATIONS = 24;

/** A text, a bracketed name, a date, a remark, or one other character. */
const TOKEN = /"(?:[^"]|"")*"|\[[^\]]*\]|#[^#\s][^#]*#|'.*$|[^]/g;
const OPERATOR = /^ (?:&|\+|-|\*|\/|And|Or|Xor) /;

interface Cut {
	/** The line up to the break, and where the rest starts. */
	readonly head: string;
	readonly rest: string;
}

/** Whether a text stands where `a & b` can take its place as it is. */
const standsAlone = (before: string, after: string): boolean =>
	/(?:\(|, |& |[^<>] = |^)$/.test(before) && /^(?:\)|,| &|$)/.test(after);

/** Two texts for one that goes over the width. */
function halves(line: string, start: number, end: number, width: number): Cut | null {
	let at = Math.min(width, end - 2);
	const space = line.lastIndexOf(' ', at - 1) + 1;
	if (space > start + 1 && at - space < 60) at = space;
	// (Not between the two quotes that stand for one.)
	const quotes = /"*$/.exec(line.slice(start + 1, at))?.[0].length ?? 0;
	if (quotes % 2) at--;
	if (at <= start + 1) return null;
	const alone = standsAlone(line.slice(0, start), line.slice(end));
	const first = `${line.slice(0, start)}${alone ? '' : '('}${line.slice(start, at)}"`;
	return { head: first, rest: `& "${line.slice(at, end)}${alone ? '' : ')'}${line.slice(end)}` };
}

/** The first part of a statement, as long as the width lets it be. */
function cut(line: string, width: number): Cut | null {
	let best = 0;
	for (const { 0: token, index } of line.matchAll(TOKEN)) {
		const end = index + token.length;
		if (end > width) {
			if (best > width / 3 || token[0] !== '"') break;
			const two = halves(line, index, end, width);
			if (two) return two;
			break;
		}
		if (token === ',' && line[end] === ' ') best = end;
		else if (token === ' ' && OPERATOR.test(line.slice(index, index + 5))) best = index;
	}
	return best ? { head: line.slice(0, best), rest: line.slice(best).trimStart() } : null;
}

/** Where the remark of a line starts, or its end. */
function remarkOf(line: string): number {
	for (const { 0: token, index } of line.matchAll(TOKEN)) if (token[0] === "'") return index;
	return line.length;
}

/** A line as VBA takes it, or null when a statement is too long for that. */
function broken(line: string): string[] | null {
	const indent = /^\s*/.exec(line)?.[0] ?? '';
	const at = remarkOf(line);
	const out: string[] = [];
	const remark = line.slice(at + 1);
	for (let i = 0; i < remark.length; i += WIDTH)
		out.push(`${indent}'${remark.slice(i, i + WIDTH)}`);
	// (A piece that ends in ` _` would take the next line with it.)
	const notes = out.map((n) => n.replace(/(\s)_\s*$/, '$1_.'));
	let rest = line.slice(0, at).trimEnd();
	if (!rest.trim()) return notes;
	const code: string[] = [];
	let lead = '';
	while (lead.length + rest.length > WIDTH) {
		const two = cut(rest, WIDTH - lead.length);
		if (!two) return null;
		code.push(`${lead}${two.head} _`);
		rest = two.rest;
		lead = `${indent}\t`;
	}
	code.push(lead + rest);
	return code.length > CONTINUATIONS + 1 ? null : [...notes, ...code];
}

/** The code of a module with no line that is too long, and the lines no break helps. */
export function withShortLines(code: string): { code: string; tooLong: number } {
	let tooLong = 0;
	const lines = code.split('\n').flatMap((written) => {
		if (written.length <= LIMIT) return [written];
		const end = written.endsWith('\r') ? '\r' : '';
		const parts = broken(end ? written.slice(0, -1) : written);
		if (!parts) tooLong++;
		return parts ? parts.map((p) => p + end) : [written];
	});
	return { code: lines.join('\n'), tooLong };
}
