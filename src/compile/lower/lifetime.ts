// Wraps a procedure that counts objects (`ProcContext.lifetime`) in its lifetime code, the
// compiled form of what VBA does when an activation begins and ends:
// - on entry it reads the run's termination queue and its position, and holds the objects it is
//   given and `Me` (a method's object is not terminated while the method runs);
// - every exit releases its locals in reverse order of declaration, then its result, its
//   parameters, the With subjects and For Each cursors it still holds, the temporaries its caller
//   made for it and `Me`; the caller's statement end collects what that leaves unreferenced;
// - an error leaving it releases the same, then collects at its own depth, so its objects terminate
//   before a caller's handler runs.
// The pass runs before `LimitInstrumenter`, so the depth is still the procedure's own when the
// releases queue objects.
import type { BoundProcedure, ParamSymbol } from 'vba-interpreter/semantic';
import { exprStmt, method, prop, rtCall, throwStmt } from '../ir/build';
import type { JsExpr, JsId, JsStmt } from '../ir/nodes';
import { holdsObjects } from './analysis';
import { ME, type ProcContext } from './context';
import {
	DEPTH,
	GUARD,
	HELD_ARGS,
	PIN_MARK,
	QUEUE,
	QUEUE_MARK,
	RETURNED,
	RUN_GUARD,
	THROWN,
} from './internal';
import type { Lowering } from './lowering';

const constant = (id: JsId, init: JsExpr): JsStmt => ({ k: 'let', kind: 'const', id, init });

export class LifetimeInstrumenter {
	constructor(
		private readonly ctx: ProcContext,
		private readonly L: Lowering,
	) {}

	/** Entry statements (after the frame is initialised): queue position, borrows, holds. */
	prologue(): JsStmt[] {
		const out: JsStmt[] = [];
		const mark =
			this.ctx.pins > 0 && !this.ctx.flat
				? [constant(PIN_MARK, prop(prop(GUARD, 'pins'), 'size'))]
				: [];
		if (!this.ctx.lifetime) return mark;
		out.push(constant(QUEUE, prop(GUARD, 'q')), constant(QUEUE_MARK, prop(QUEUE, 'mark')));
		const params = this.objectParams().map((p) => this.ctx.frame.get(p) as JsId);
		if (params.length > 0) out.push(constant(HELD_ARGS, rtCall('hold', ...params)));
		if (this.hasMe()) out.push(exprStmt(rtCall('hd', prop(ME, 'value'))));
		if (this.ctx.program.analysis.asked.has(this.ctx.proc)) out.push(exprStmt(rtCall('bd')));
		// What was held for the parameters is no longer among the borrows.
		return [...out, ...mark];
	}

	/** The body with releases before every return and an error exit that collects. */
	wrap(body: readonly JsStmt[]): JsStmt[] {
		if (!this.ctx.lifetime) return [...body];
		const release = this.releases();
		const block = this.block(body, release);
		const handler: JsStmt[] = [
			exprStmt(method(RUN_GUARD, 'fail', THROWN, DEPTH)),
			// The statement that failed gives back what it borrowed.
			...(this.ctx.pins > 0 && !this.ctx.flat
				? [exprStmt(method(prop(GUARD, 'pins'), 'unpin', PIN_MARK))]
				: []),
			...release,
			exprStmt(this.L.settle(rtCall('gcErr', THROWN, DEPTH, QUEUE_MARK))),
			throwStmt(THROWN),
		];
		return [{ k: 'try', block, param: THROWN, handler, finalizer: null }];
	}

	/** The parameters that can be given an object. */
	private objectParams(): ParamSymbol[] {
		return this.ctx.proc.params.filter((p) => holdsObjects(p.type));
	}

	/** Releases a parameter: the procedure's own copy, or the temporary a reference is to. */
	private releaseParam(p: ParamSymbol): JsExpr {
		const id = this.ctx.frame.get(p) as JsId;
		return this.ctx.program.sigs.byRef(p) ? rtCall('rlArg', HELD_ARGS, id) : rtCall('rl', id);
	}

	private hasMe(): boolean {
		return this.ctx.module.perInstance;
	}

	/** What leaving releases, in VBA's order. */
	private releases(): JsStmt[] {
		const proc: BoundProcedure = this.ctx.proc;
		const variables = [...(proc.result ? [proc.result] : []), ...proc.locals].filter((v) =>
			holdsObjects(v.type),
		);
		const rl = (e: JsExpr): JsExpr => rtCall('rl', e);
		const params = this.objectParams();
		return [
			...variables.reverse().map((v) => rl(this.ctx.frame.get(v) as JsId)),
			...[...params].reverse().map((p) => this.releaseParam(p)),
			...[...this.ctx.heldWith, ...this.ctx.heldEach].map(rl),
			...(params.length > 0 ? [rl(HELD_ARGS)] : []),
			...(this.hasMe() ? [rl(prop(ME, 'value'))] : []),
		].map(exprStmt);
	}

	private block(body: readonly JsStmt[], release: readonly JsStmt[]): JsStmt[] {
		const out: JsStmt[] = [];
		for (const s of body) {
			if (s.k === 'return') out.push(...this.exit(s.value, release));
			else out.push(this.stmt(s, release));
		}
		if (!endsInExit(out)) out.push(...release);
		return out;
	}

	private exit(value: JsExpr | null, release: readonly JsStmt[]): JsStmt[] {
		if (value === null || value.k === 'lit') return [...release, { k: 'return', value }];
		return [
			{
				k: 'block',
				body: [constant(RETURNED, value), ...release, { k: 'return', value: RETURNED }],
			},
		];
	}

	private stmt(s: JsStmt, release: readonly JsStmt[]): JsStmt {
		const inner = (b: readonly JsStmt[]): JsStmt[] => this.nested(b, release);
		switch (s.k) {
			case 'if':
				return { ...s, then: inner(s.then), else: s.else ? inner(s.else) : null };
			case 'while':
				return { ...s, body: inner(s.body) };
			case 'try':
				return {
					...s,
					block: inner(s.block),
					handler: s.handler ? inner(s.handler) : null,
					finalizer: s.finalizer ? inner(s.finalizer) : null,
				};
			case 'switch':
				return { ...s, cases: s.cases.map((c) => ({ ...c, body: inner(c.body) })) };
			case 'block':
				return { ...s, body: inner(s.body) };
			default:
				// Nested functions (arrows) have returns of their own.
				return s;
		}
	}

	/** A nested block: only its returns change (falling off its end is not an exit). */
	private nested(body: readonly JsStmt[], release: readonly JsStmt[]): JsStmt[] {
		const out: JsStmt[] = [];
		for (const s of body) {
			if (s.k === 'return') out.push(...this.exit(s.value, release));
			else out.push(this.stmt(s, release));
		}
		return out;
	}
}

function endsInExit(body: readonly JsStmt[]): boolean {
	const last = body[body.length - 1];
	if (!last) return false;
	if (last.k === 'return' || last.k === 'throw') return true;
	return last.k === 'block' && endsInExit(last.body);
}
