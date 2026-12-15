// The control shape of a procedure body, decided before it is translated:
// - `plain`: no jumps. Labels become `// @vba Label:` comments, `On Error Resume Next` wraps the
//   statements after it (linear source order) in `try`/`catch`.
// - `handler`: the classic `On Error GoTo Handler ... Exit Sub / Handler: ... [Resume Cleanup]`,
//   written as `try { ... } catch (e) { ... }` (and the cleanup statements after it).
// - `machine`: other jumps between labels of the procedure's top level, written as a labelled
//   `for (;;) switch (state)` loop, one case per label.
// - `broken`: a jump target inside a block; each such jump is reported and raises error 445 when it runs.
import type { Span, Statement } from 'vba-interpreter/lang';
import { forEachStatement, type BoundProcedure } from 'vba-interpreter/semantic';

export type Shape =
	| { readonly kind: 'plain' }
	| {
			readonly kind: 'handler';
			/** Index of `On Error GoTo Handler` in the top-level body. */
			readonly onError: number;
			/** Index of the `Handler:` label. */
			readonly handler: number;
			/** Index of the label the handler resumes at (`Resume Cleanup`), or -1. */
			readonly resume: number;
			readonly next: boolean;
	  }
	| {
			readonly kind: 'subroutines';
			/** Each GoSub target: the index of its label and of the `Return` that ends it. */
			readonly sections: readonly { readonly label: number; readonly end: number }[];
	  }
	| {
			readonly kind: 'machine';
			readonly handlers: boolean;
			readonly track: boolean;
			readonly blocks: boolean;
	  }
	| { readonly kind: 'broken'; readonly reason: string; readonly span: Span };

const JUMPS = new Set(['GoTo', 'GoSub', 'Return', 'OnGoTo', 'Resume']);

const labelKey = (name: string): string => name.toLowerCase();

export function shapeOf(proc: BoundProcedure): Shape {
	const body = proc.declaration.body;
	const jumps: Statement[] = [];
	let numbered = false;
	let next = false;
	let nested = false;
	let complex = false;
	let scoped = false;
	let nestedDirective = false;
	const top = new Set(body);
	const labels = new Set<string>();
	const onErrors: Extract<Statement, { kind: 'OnError' }>[] = [];
	forEachStatement(body, (s) => {
		if (s.kind === 'Label') labels.add(labelKey(s.label.name));
		if (s.kind === 'OnError' && !top.has(s)) nestedDirective = true;
		if (s.kind === 'ForEach' || s.kind === 'With') scoped = true;
		if (
			s.kind === 'For' ||
			s.kind === 'SelectCase' ||
			(s.kind === 'DoLoop' && s.condition?.position === 'post')
		)
			complex = true;
		if (complex || s.kind === 'If' || s.kind === 'While' || s.kind === 'DoLoop') nested = true;
		if (s.kind === 'Label' && s.label.isLineNumber) numbered = true;
		if (s.kind === 'OnError' && s.action === 'resumeNext') next = true;
		if (JUMPS.has(s.kind)) jumps.push(s);
		if (s.kind === 'OnError' && s.action === 'goto') onErrors.push(s);
	});
	if (
		jumps.length === 0 &&
		onErrors.length === 0 &&
		!(numbered && next) &&
		(!nestedDirective || scoped)
	)
		return { kind: 'plain' };
	const topIndex = new Map<string, number>();
	body.forEach((s, i) => {
		if (s.kind === 'Label') topIndex.set(labelKey(s.label.name), i);
	});
	const handler = handlerShape(body, jumps, onErrors, topIndex);
	if (handler?.kind === 'handler' && !numbered && !(handler.next && complex && !scoped))
		return handler;
	const subroutines = subroutineShape(body, jumps, onErrors, topIndex);
	if (subroutines && jumps.length > 0) return subroutines;
	// Top-level cases suffice unless a target or a return address is nested.
	let interior = false;
	for (const s of [...jumps, ...onErrors]) {
		const targets = s.kind === 'OnGoTo' ? s.labels : 'label' in s && s.label ? [s.label] : [];
		for (const t of targets) {
			if (!topIndex.has(labelKey(t.name))) {
				if (!scoped && labels.has(labelKey(t.name))) {
					interior = true;
					continue;
				}
				return {
					kind: 'broken',
					reason: `The label ${t.name} is inside a block, so the jump to it cannot be structured`,
					span: s.span,
				};
			}
		}
		if ((s.kind === 'GoSub' || (s.kind === 'OnGoTo' && s.gosub)) && !body.includes(s)) {
			if (scoped)
				return {
					kind: 'broken',
					reason: 'GoSub inside a block cannot be structured',
					span: s.span,
				};
			interior = true;
		}
	}
	const resume = jumps.some((j) => j.kind === 'Resume');
	const track = next || jumps.some((j) => j.kind === 'Resume' && j.action !== 'label');
	const blocks = interior || (!scoped && nested && (track || numbered || nestedDirective));
	return {
		kind: 'machine',
		handlers: onErrors.length > 0 || next || resume || nestedDirective,
		track,
		blocks,
	};
}

/**
 * GoSub targets as nested functions: only GoSub and Return jumps; each target a top-level label
 * that the code before it cannot fall into (an `Exit` or the previous section's `Return` comes
 * first) and that ends at a top-level `Return`; no `Exit` inside a section.
 */
function subroutineShape(
	body: readonly Statement[],
	jumps: readonly Statement[],
	onErrors: readonly Statement[],
	topIndex: ReadonlyMap<string, number>,
): Shape | null {
	if (onErrors.length > 0) return null;
	const targets = new Set<number>();
	for (const j of jumps) {
		if (j.kind === 'Return') continue;
		const labels =
			j.kind === 'GoSub' ? [j.label] : j.kind === 'OnGoTo' && j.gosub ? j.labels : null;
		if (!labels) return null;
		for (const l of labels) {
			const at = topIndex.get(labelKey(l.name));
			if (at === undefined) return null;
			targets.add(at);
		}
	}
	const sections: { label: number; end: number }[] = [];
	for (const label of [...targets].sort((a, b) => a - b)) {
		const before = body[label - 1];
		const previous = sections.at(-1);
		if (!(before?.kind === 'Exit' || (previous && previous.end === label - 1))) return null;
		let end = label + 1;
		while (end < body.length && body[end]?.kind !== 'Return') end++;
		if (end >= body.length) return null;
		let exits = false;
		forEachStatement(body.slice(label + 1, end), (s) => {
			if (
				s.kind === 'Exit' &&
				(s.target === 'Sub' || s.target === 'Function' || s.target === 'Property')
			)
				exits = true;
			if (s.kind === 'Label' && targets.has(body.indexOf(s))) exits = true;
		});
		if (exits || (previous && label <= previous.end)) return null;
		sections.push({ label, end });
	}
	// Every Return must be inside a section.
	const inSection = (s: Statement): boolean =>
		sections.some(({ label, end }) => {
			let found = false;
			forEachStatement(body.slice(label + 1, end + 1), (x) => {
				if (x === s) found = true;
			});
			return found;
		});
	if (jumps.some((j) => j.kind === 'Return' && !inSection(j))) return null;
	return { kind: 'subroutines', sections };
}

/** The `On Error GoTo H ... Exit Sub / H: ... [Resume L]` shape, if the body has it. */
function handlerShape(
	body: readonly Statement[],
	jumps: readonly Statement[],
	onErrors: readonly Extract<Statement, { kind: 'OnError' }>[],
	topIndex: ReadonlyMap<string, number>,
): Shape | null {
	const [onError] = onErrors;
	if (onErrors.length !== 1 || !onError?.label) return null;
	const k = body.indexOf(onError);
	const h = topIndex.get(labelKey(onError.label.name));
	if (k < 0 || h === undefined || h <= k + 1) return null;
	const exit = body[h - 1];
	if (exit?.kind !== 'Exit' || exit.target === 'Do' || exit.target === 'For') return null;
	let resume = -1;
	const last = body.at(-1);
	const next = jumps.length === 1 && last?.kind === 'Resume' && last.action === 'next';
	for (const j of jumps) {
		if (next) break;
		if (j.kind !== 'Resume' || j !== body.at(-1) || j.action !== 'label' || !j.label) return null;
		const l = topIndex.get(labelKey(j.label.name));
		if (l === undefined || l <= k || l >= h) return null;
		resume = l;
	}
	// Other On Error statements inside the protected region change the handler: not this shape.
	for (let i = k + 1; i < body.length; i++) {
		let other = false;
		forEachStatement([body[i] as Statement], (s) => {
			if (s.kind === 'OnError' || (next && i > h && s.kind === 'Exit')) other = true;
		});
		if (other) return null;
	}
	return { kind: 'handler', onError: k, handler: h, resume, next };
}
