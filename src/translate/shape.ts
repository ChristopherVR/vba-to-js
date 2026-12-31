// The control shape of a procedure body, decided before it is translated:
// - `plain`: no jumps. Labels become `// @vba Label:` comments, `On Error Resume Next` wraps the
//   statements after it (linear source order) in `try`/`catch`.
// - `handler`: the classic `On Error GoTo Handler ... Exit Sub / Handler: ... [Resume Cleanup]`,
//   written as `try { ... } catch (e) { ... }` (and the cleanup statements after it).
// - `machine`: other jumps, written as a labelled `for (;;) switch (state)` loop,
//   one case per label or per resumable operation.
// - `broken`: an absent jump target. Report it and raise error 445 when it runs.
import type { Expression, Span, Statement } from 'vba-interpreter/lang';
import { leavesLocked } from '../order/left-loops';
import { forEachStatement, type BoundProcedure, type BoundProgram } from 'vba-interpreter/semantic';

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

/**
 * Whether evaluating a loop's bound can raise an error: anything but numbers, numeric variables and
 * constants, and their sums and products.
 */
function boundFails(bound: BoundProgram, e: Expression | null): boolean {
	switch (e?.kind) {
		case undefined:
		case 'NumberLiteral':
			return false;
		case 'Name': {
			const type = bound.typeOf(e);
			const b = bound.binding(e)?.kind;
			return b === 'procedure' || type.kind !== 'scalar' || type.name === 'String';
		}
		case 'Paren':
			return boundFails(bound, e.expression);
		case 'Unary':
			return boundFails(bound, e.operand);
		case 'Binary':
			return (
				!['+', '-', '*'].includes(e.operator) ||
				boundFails(bound, e.left) ||
				boundFails(bound, e.right)
			);
		default:
			return true;
	}
}

/** Whether the end of a loop can fail: a test, a counter that runs out, or nothing to go over. */
function endFails(bound: BoundProgram, s: Statement): boolean {
	if (s.kind === 'DoLoop') return s.condition?.position === 'post';
	if (s.kind === 'ForEach') return bound.typeOf(s.collection).kind === 'variant';
	if (s.kind !== 'For') return false;
	const type = bound.typeOf(s.counter);
	return type.kind === 'scalar' && (type.name === 'Byte' || type.name === 'Integer');
}

/** `leaves`: the statements that leave a loop when they fail (see `joinedEnds`). */
export function shapeOf(
	proc: BoundProcedure,
	bound: BoundProgram,
	leaves: ReadonlyMap<Statement, number> = new Map(),
): Shape {
	const body = proc.declaration.body;
	const jumps: Statement[] = [];
	let numbered = false;
	let next = false;
	let nested = false;
	let complex = false;
	let nestedDirective = false;
	// `On Error Resume Next` enters the body of a For whose bounds fail, with the error at its Next.
	let brokenFor = false;
	// A For Each that such an error leaves keeps its array locked.
	let leftEach = false;
	const top = new Set(body);
	const labels = new Set<string>();
	const onErrors: Extract<Statement, { kind: 'OnError' }>[] = [];
	forEachStatement(body, (s) => {
		if (s.kind === 'Label') labels.add(labelKey(s.label.name));
		if (s.kind === 'OnError' && !top.has(s)) nestedDirective = true;
		if (
			s.kind === 'For' ||
			s.kind === 'ForEach' ||
			s.kind === 'With' ||
			s.kind === 'SelectCase' ||
			(s.kind === 'DoLoop' && s.condition?.position === 'post')
		)
			complex = true;
		if (complex || s.kind === 'If' || s.kind === 'While' || s.kind === 'DoLoop') nested = true;
		if (s.kind === 'Label' && s.label.isLineNumber) numbered = true;
		if (s.kind === 'OnError' && s.action === 'resumeNext') next = true;
		if (next && s.kind === 'For' && [s.start, s.end, s.step].some((e) => boundFails(bound, e)))
			brokenFor = true;
		// An error in the end of a loop leaves the loops around it that end on the same line.
		if (leaves.has(s) && endFails(bound, s)) brokenFor = true;
		if (s.kind === 'ForEach' && leaves.has(s.body.at(-1) as Statement)) leftEach = true;
		if (JUMPS.has(s.kind)) jumps.push(s);
		if (s.kind === 'OnError' && s.action === 'goto') onErrors.push(s);
	});
	const left =
		!proc.module.basic &&
		(leavesLocked(bound, proc) || (leftEach && leavesLocked(bound, proc, body)));
	if (
		!left &&
		jumps.length === 0 &&
		onErrors.length === 0 &&
		!(numbered && next) &&
		!nestedDirective &&
		!brokenFor
	)
		return { kind: 'plain' };
	const topIndex = new Map<string, number>();
	body.forEach((s, i) => {
		if (s.kind === 'Label') topIndex.set(labelKey(s.label.name), i);
	});
	const handler = handlerShape(body, jumps, onErrors, topIndex);
	if (
		handler?.kind === 'handler' &&
		!left &&
		!numbered &&
		!(handler.next && complex) &&
		(proc.module.basic || !leavesLocked(bound, proc, afterErrors(body, handler)))
	)
		return handler;
	const subroutines = subroutineShape(body, jumps, onErrors, topIndex);
	if (subroutines && jumps.length > 0 && !next && !left) return subroutines;
	// Top-level cases suffice unless a target or a return address is nested.
	let interior = false;
	for (const s of [...jumps, ...onErrors]) {
		const targets = s.kind === 'OnGoTo' ? s.labels : 'label' in s && s.label ? [s.label] : [];
		for (const t of targets) {
			if (!topIndex.has(labelKey(t.name))) {
				if (labels.has(labelKey(t.name))) {
					interior = true;
					continue;
				}
				return {
					kind: 'broken',
					reason: `The label ${t.name} does not exist in this procedure`,
					span: s.span,
				};
			}
		}
		if ((s.kind === 'GoSub' || (s.kind === 'OnGoTo' && s.gosub)) && !body.includes(s)) {
			interior = true;
		}
	}
	const resume = jumps.some((j) => j.kind === 'Resume');
	const track = next || jumps.some((j) => j.kind === 'Resume' && j.action !== 'label');
	const caught =
		onErrors.length > 0 && !proc.module.basic && leavesLocked(bound, proc, body, resume);
	const blocks = interior || left || caught || (nested && (track || numbered || nestedDirective));
	return {
		kind: 'machine',
		handlers: onErrors.length > 0 || next || resume || nestedDirective,
		track,
		blocks,
	};
}

/** What runs once an error has left a loop of the protected region: the handler, and the cleanup. */
const afterErrors = (
	body: readonly Statement[],
	{ handler, resume }: Extract<Shape, { kind: 'handler' }>,
): readonly Statement[] => body.slice(resume < 0 ? handler : Math.min(resume, handler));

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

/** An expression that only reads names and literals. */
function plainValue(e: Expression): boolean {
	switch (e.kind) {
		case 'Name':
		case 'NumberLiteral':
		case 'StringLiteral':
		case 'BooleanLiteral':
		case 'NothingLiteral':
			return true;
		case 'Paren':
			return plainValue(e.expression);
		case 'Unary':
			return e.operator === 'Not' && plainValue(e.operand);
		case 'Binary':
			return (
				(e.operator === '&' || e.operator === 'Is') && plainValue(e.left) && plainValue(e.right)
			);
		default:
			return false;
	}
}

/**
 * Statements that clean up: they set variables, or properties (`Application.ScreenUpdating = True`),
 * to plain values.
 */
function cannotFail(s: Statement): boolean {
	switch (s.kind) {
		case 'Label':
		case 'Exit':
			return true;
		case 'Assignment':
			return (s.target.kind === 'Name' || s.target.kind === 'MemberAccess') && plainValue(s.value);
		case 'Print':
			return s.items.every((i) => !i.value || plainValue(i.value));
		case 'If':
			return (
				s.branches.every((b) => plainValue(b.condition) && b.body.every(cannotFail)) &&
				(s.elseBody ?? []).every(cannotFail)
			);
		default:
			return false;
	}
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
		// The handler still guards the code it resumes at: a failure there runs it again.
		if (!body.slice(l, h).every(cannotFail)) return null;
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
