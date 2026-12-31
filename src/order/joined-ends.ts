// `For Each x In v: c.Add x: Next`: the Next, Loop or Wend of a loop that is written on one line is
// no place Resume Next goes to. When the statement before it fails, the program goes on after the
// loop, and after the loops around it that are on that line too. The same when the end of a loop
// inside it fails. A loop that begins on an earlier line goes on with its next turn, and End With,
// End Select and an empty statement (`: :`) are places to go on from.
import type { Statement } from 'vba-interpreter/lang';
import { forEachStatement, type BoundProgram } from 'vba-interpreter/semantic';

type Loop = Extract<Statement, { kind: 'For' | 'ForEach' | 'DoLoop' | 'While' }>;

const isLoop = (s: Statement): s is Loop =>
	s.kind === 'For' || s.kind === 'ForEach' || s.kind === 'DoLoop' || s.kind === 'While';

/** Statements with an end of their own, where the program goes on. */
const ENDED: ReadonlySet<Statement['kind']> = new Set(['If', 'With', 'SelectCase', 'Label']);

/** The last statement of a loop on one line whose end comes one colon after that statement. */
function joinedLast(s: Loop, source: string): Statement | undefined {
	const last = s.body[s.body.length - 1];
	if (!last || ENDED.has(last.kind)) return undefined;
	const part = (from: number) =>
		source.slice(from, s.span.end.offset).replace(/[ \t]_[ \t]*\r?\n/g, ' ');
	if (/[\r\n]/.test(part(s.span.start.offset))) return undefined;
	const [gap = ''] = /^[^A-Za-z]*/.exec(part(last.span.end.offset)) ?? [];
	return gap.split(':').length > 2 ? undefined : last;
}

/**
 * How many loops around it a statement leaves when it fails under Resume Next, for those that
 * leave any. For a loop, that is when its own end fails.
 */
export function joinedEnds(
	bound: BoundProgram,
	sourceOf: (module: string) => string,
): ReadonlyMap<Statement, number> {
	const out = new Map<Statement, number>();
	for (const p of bound.procedures()) {
		const source = sourceOf(p.module.name);
		if (!/\bResume[ \t]+Next\b/i.test(source)) continue;
		// (A loop comes before those inside it.)
		forEachStatement(p.declaration.body, (s: Statement) => {
			const last = isLoop(s) ? joinedLast(s, source) : undefined;
			if (last) out.set(last, (out.get(s) ?? 0) + 1);
		});
	}
	return out;
}
