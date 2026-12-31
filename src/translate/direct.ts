// Direct returns. A Function whose result is never read and only assigned where the procedure
// then leaves (an assignment followed by `Exit Function`, or in tail position: last in the body,
// or last in a branch of an If or Select Case that is itself in tail position) translates
// `F = x` as `return x`, with no result variable. Any other Function keeps a `result` variable
// that `return result` gives back, and so does one with `On Error Resume Next`, where a value that
// fails leaves the result as it is.
import type { Expression, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import type { BoundProcedure, BoundProgram, StaticType } from 'vba-interpreter/semantic';
import { call, type Expr, type Stmt } from '../ts/ast';
import type { CommentIndex } from '../front/comments';
import type { BodyTranslator } from './body';
import { basicStore, coerceLet, storeReference } from './coerce';
import { at } from './context';
import { nullableStore } from './null-text';
import { exportedVariant } from './numeric-variant';

type Assignment = Extract<Statement, { kind: 'Assignment' }>;

/** Whether `s` assigns the procedure's result. */
function assignsResult(bound: BoundProgram, s: Statement): s is Assignment {
	if (s.kind !== 'Assignment' || s.target.kind !== 'Name') return false;
	return bound.binding(s.target)?.kind === 'result';
}

const isExit = (s: Statement | undefined): boolean =>
	s?.kind === 'Exit' && (s.target === 'Function' || s.target === 'Property');

/** Whether errors are ignored somewhere in the body. */
const resumesNext = (body: readonly Statement[]): boolean =>
	body.some(
		(s) =>
			(s.kind === 'OnError' && s.action === 'resumeNext') ||
			[...branches(s), ...loopBodies(s)].some(resumesNext),
	);

/** The branch bodies of an If or Select Case (where tail position carries on). */
function branches(s: Statement): (readonly Statement[])[] {
	if (s.kind === 'If')
		return [...s.branches.map((b) => b.body), ...(s.elseBody ? [s.elseBody] : [])];
	if (s.kind === 'SelectCase')
		return [...s.cases.map((c) => c.body), ...(s.elseBody ? [s.elseBody] : [])];
	return [];
}

/** The loop and With bodies of a statement (never tail position). */
function loopBodies(s: Statement): (readonly Statement[])[] {
	switch (s.kind) {
		case 'For':
		case 'ForEach':
		case 'DoLoop':
		case 'While':
		case 'With':
			return [s.body];
		default:
			return [];
	}
}

export class DirectReturns {
	private constructor(private readonly returnable: ReadonlySet<Statement>) {}

	/** Direct returns for the procedure, or null when it needs a result variable. */
	static for(
		bound: BoundProgram,
		proc: BoundProcedure,
		comments: CommentIndex,
	): DirectReturns | null {
		if (proc.kind !== 'Function' && proc.kind !== 'PropertyGet') return null;
		if (resumesNext(proc.declaration.body)) return null;
		const returnable = new Set<Statement>();
		let ok = true;
		const visit = (list: readonly Statement[], tail: boolean): void => {
			list.forEach((s, i) => {
				const last = i === list.length - 1;
				// A bare Exit Function returns the result so far. Keep the result
				// variable to distinguish that from explicitly returning zero.
				const previous = list[i - 1];
				if (isExit(s) && (!previous || !assignsResult(bound, previous))) ok = false;
				// One `return` cannot be half in a `#If` block.
				if (
					isExit(s) &&
					previous &&
					comments.isConditional(previous.span.end.offset, s.span.start.offset)
				)
					ok = false;
				if (assignsResult(bound, s)) {
					if ((last && tail) || isExit(list[i + 1])) returnable.add(s);
					else ok = false;
				}
				for (const b of branches(s)) visit(b, tail && last);
				for (const b of loopBodies(s)) visit(b, false);
			});
		};
		visit(proc.declaration.body, true);
		if (!ok || readsResult(bound, proc.declaration.body)) return null;
		return new DirectReturns(returnable);
	}

	/**
	 * At statement `i` of a list: a returnable result assignment becomes `return value` (with the
	 * `Exit Function` after it); returns how many statements it consumed (0 when it does not apply).
	 */
	returnAt(list: readonly Statement[], i: number, out: Stmt[], body: BodyTranslator): number {
		const s = list[i] as Statement;
		if (!this.returnable.has(s) || s.kind !== 'Assignment') return 0;
		const result = body.proc.procedure.result;
		const translated = (): Expr =>
			!result
				? body.x.expr(s.value)
				: s.assignment === 'Set'
					? storeReference(
							body.x,
							s.value,
							result.type,
							body.x.coerced(s.value, result.type),
							result.type.kind === 'variant' && !body.ctx.module.basic,
						)
					: (basicStore(body.x, s, result.type) ??
						nullableStore(body.x, result, s.value) ??
						letResult(body, s.value, result.type));
		const value = body.x.order.alone(s.value, translated);
		const native =
			s.assignment !== 'Set' &&
			exportedVariant(body.proc.procedure) &&
			body.x.typeOf(s.value).kind !== 'object';
		out.push({
			kind: 'return',
			value: native ? call(body.x.helper('variantResult'), [value]) : value,
			at: at(s.span),
		});
		if (isExit(list[i + 1])) {
			const trailing = body.ctx.comments.trailingOn(s.span.end.line);
			if (trailing) body.attachTrailing(out, trailing);
			return 2;
		}
		return 1;
	}
}

/**
 * The value of `F = value`. A Variant result reads the default member of an object, as the
 * assignment to a result variable does.
 */
function letResult(body: BodyTranslator, value: Expression, type: StaticType): Expr {
	const { x, ctx } = body;
	const reads =
		type.kind === 'variant' && x.typeOf(value).kind === 'variant' && ctx.objects.mayBeObject(value);
	return reads
		? call(x.helper('copyArray'), [call(x.helper('asVariant'), [x.coerced(value, type)])])
		: coerceLet(x, value, type);
}

/** Whether the body reads the result variable anywhere but as the target of an assignment. */
function readsResult(bound: BoundProgram, body: readonly Statement[]): boolean {
	let found = false;
	const visit = (n: Expression | Statement): void => {
		if (found) return;
		if (n.kind === 'Name' && 'name' in n && typeof n.name === 'object') {
			if (bound.binding(n as Expression)?.kind === 'result') found = true;
		}
		if (n.kind === 'Assignment' && assignsResult(bound, n)) {
			visit(n.value);
			return;
		}
		forEachChild(n, visit as never);
	};
	for (const s of body) visit(s);
	return found;
}

/** Whether a translated body returns on every path (so no default `return` follows it). */
export function alwaysReturns(body: readonly Stmt[]): boolean {
	for (let i = body.length - 1; i >= 0; i--) {
		const s = body[i] as Stmt;
		if (s.kind === 'comment' || s.kind === 'blank') continue;
		if (s.kind === 'return' || s.kind === 'throw') return true;
		if (s.kind === 'if') {
			const e = s.else;
			if (!alwaysReturns(s.then) || e === undefined) return false;
			return Array.isArray(e) ? alwaysReturns(e as readonly Stmt[]) : alwaysReturns([e as Stmt]);
		}
		if (s.kind === 'switch') {
			return (
				s.cases.some((c) => c.tests.length === 0) && s.cases.every((c) => alwaysReturns(c.body))
			);
		}
		return false;
	}
	return false;
}

/** Whether some statement of a body, however deep, returns a value or throws. */
export function returnsSomewhere(body: readonly Stmt[]): boolean {
	const inside = (n: unknown): boolean => {
		if (Array.isArray(n)) return n.some(inside);
		if (typeof n !== 'object' || n === null) return false;
		const { kind, value } = n as { kind?: unknown; value?: unknown };
		if (kind === 'arrow' || kind === 'function') return false;
		return (kind === 'return' && value !== undefined) || Object.values(n).some(inside);
	};
	return inside(body);
}
