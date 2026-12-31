// Where statement lowerers put their output. A procedure without jumps or error trapping is
// lowered to structured JavaScript (`StructuredSink`: if/while/break); one with labels, GoTo,
// GoSub, On Error or Resume is lowered to a flat instruction list (`FlatSink`) that the
// `ControlFlowLowerer` turns into a dispatch loop. Statement lowerers only see the `FlowSink`
// interface, so each VBA statement is lowered once for both shapes.
import { breakStmt, ifStmt, not, returnStmt, whileStmt, lit } from '../../ir/build';
import type { JsExpr, JsId, JsStmt } from '../../ir/nodes';
import { LowerError } from '../errors';
import { InstrBuilder, type Instr, type LabelName } from '../flow/instructions';

/** `While` loops cannot be left with Exit (Exit Do skips them to the enclosing Do). */
export type LoopKind = 'Do' | 'For' | 'While';

export interface LoopSpec {
	readonly kind: LoopKind;
	/** Tested before each iteration; the loop ends when it is false. */
	readonly pre?: () => JsExpr;
	/** Flat only: `pre` as it is tested on the way in, when that differs. */
	readonly first?: () => JsExpr;
	readonly body: () => void;
	/** Flat only: runs before the loop goes back to `pre`. */
	readonly again?: readonly JsStmt[];
	/** Runs after each iteration's body (the For step). */
	readonly update?: () => JsStmt[];
	/** Tested after each iteration; the loop ends when it is false. */
	readonly post?: () => JsExpr;
	/** Runs whenever the loop is left normally or by Exit (For Each closes its cursor). */
	readonly cleanup?: readonly JsStmt[];
	/** The procedure does what `cleanup` does when it leaves the loop itself. */
	readonly unprotected?: boolean;
	/** Flat only: how many loops around it are left with it when its end fails. */
	readonly leaves?: number | undefined;
}

export interface IfArm {
	readonly test: () => JsExpr;
	readonly body: () => void;
}

export interface FlowSink {
	/** The code of one statement (`line` is its line-table index, -1 when it has none). */
	code(body: readonly JsStmt[]): void;
	/** Code that belongs to the statement whose `code` comes next (retried with it by Resume). */
	lead(body: readonly JsStmt[]): void;
	ifElse(arms: readonly IfArm[], otherwise: (() => void) | null): void;
	loop(spec: LoopSpec): void;
	exitLoop(kind: 'Do' | 'For'): void;
	/** The statement before leaves `loops` loops when it fails under Resume Next. */
	leaves(loops: number): void;
	exitProc(): void;
	/** Flat only: a jump target, jumps and the other instructions of `flow/instructions.ts`. */
	readonly flat: InstrBuilder | null;
}

/** Nested JavaScript statements. */
export class StructuredSink implements FlowSink {
	readonly flat = null;
	private readonly stack: JsStmt[][] = [[]];
	private readonly loops: { readonly kind: LoopKind; readonly label: JsId }[] = [];

	constructor(
		private readonly exitValue: () => JsExpr | null,
		private readonly loopLabel: () => JsId,
	) {}

	get body(): JsStmt[] {
		return this.stack[0] as JsStmt[];
	}

	private get top(): JsStmt[] {
		return this.stack[this.stack.length - 1] as JsStmt[];
	}

	private collect(fn: () => void): JsStmt[] {
		this.stack.push([]);
		fn();
		return this.stack.pop() as JsStmt[];
	}

	code(body: readonly JsStmt[]): void {
		this.top.push(...body);
	}

	lead(body: readonly JsStmt[]): void {
		this.code(body);
	}

	ifElse(arms: readonly IfArm[], otherwise: (() => void) | null): void {
		let tail: JsStmt[] | null = otherwise ? this.collect(otherwise) : null;
		for (let i = arms.length - 1; i >= 0; i--) {
			const arm = arms[i] as IfArm;
			const stmt = ifStmt(arm.test(), this.collect(arm.body), tail);
			tail = [stmt];
		}
		if (tail) this.top.push(...tail);
	}

	loop(spec: LoopSpec): void {
		const label = this.loopLabel();
		this.loops.push({ kind: spec.kind, label });
		const body: JsStmt[] = [];
		if (spec.pre) body.push(ifStmt(not(spec.pre()), [breakStmt(label)]));
		body.push(...this.collect(spec.body));
		if (spec.update) body.push(...spec.update());
		if (spec.post) body.push(ifStmt(not(spec.post()), [breakStmt(label)]));
		this.loops.pop();
		const loop = whileStmt(lit(true), body, label);
		if (spec.unprotected) this.top.push(loop, ...(spec.cleanup ?? []));
		else if (spec.cleanup && spec.cleanup.length > 0) {
			this.top.push({
				k: 'try',
				block: [loop],
				param: null,
				handler: null,
				finalizer: [...spec.cleanup],
			});
		} else this.top.push(loop);
	}

	exitLoop(kind: 'Do' | 'For'): void {
		const loop = [...this.loops].reverse().find((l) => l.kind === kind);
		if (!loop) throw new LowerError(`Exit ${kind} not within ${kind}`, null);
		this.top.push(breakStmt(loop.label));
	}

	leaves(): void {
		// Nothing resumes in a procedure without On Error.
	}

	exitProc(): void {
		this.top.push(returnStmt(this.exitValue()));
	}
}

/** A flat instruction list with synthetic labels for the structured statements. */
export class FlatSink implements FlowSink {
	readonly flat = new InstrBuilder();
	/** An early return or an unhandled error may bypass an arbitrary number
	 * of loop ends. Finalize each started cursor at procedure exit too. */
	readonly finalizer: JsStmt[] = [];
	private leading: readonly JsStmt[] = [];
	private readonly loops: {
		readonly kind: LoopKind;
		readonly end: LabelName;
		readonly cleanup: readonly JsStmt[];
		/** After the cleanup, when a statement that fails goes there. */
		past?: LabelName;
	}[] = [];

	constructor(private readonly exitValue: () => JsExpr | null) {}

	get instructions(): readonly Instr[] {
		return this.flat.list;
	}

	code(body: readonly JsStmt[]): void {
		this.flat.code([...this.leading, ...body], -1);
		this.leading = [];
	}

	lead(body: readonly JsStmt[]): void {
		this.leading = body;
	}

	ifElse(arms: readonly IfArm[], otherwise: (() => void) | null): void {
		const end = this.flat.fresh('endif');
		for (const arm of arms) {
			const next = this.flat.fresh('else');
			this.flat.branch(arm.test(), next, -1);
			arm.body();
			this.flat.jump(end);
			this.flat.label(next);
		}
		otherwise?.();
		this.flat.label(end);
	}

	loop(spec: LoopSpec): void {
		const top = this.flat.fresh('loop');
		const end = this.flat.fresh('endloop');
		const cleanup = spec.cleanup ?? [];
		const frame: (typeof this.loops)[number] = { kind: spec.kind, end, cleanup };
		this.loops.push(frame);
		// The end of a loop that fails can leave the loops around it as well.
		const ending = (update: readonly JsStmt[], test: JsExpr, to: LabelName): void => {
			this.flat.push({ k: 'next', update, test, top: to, line: -1 });
			if (spec.leaves) this.leaves(spec.leaves + 1);
		};
		if (spec.pre && spec.update) {
			// A For loop: the increment and the test are one instruction (see `next`).
			this.flat.branch((spec.first ?? spec.pre)(), end, -1);
			this.flat.label(top);
			spec.body();
			ending(spec.update(), spec.pre(), top);
		} else {
			this.flat.label(top);
			const body = this.flat.fresh('body');
			if (spec.pre) this.flat.branch(spec.pre(), end, -1);
			this.flat.label(body);
			spec.body();
			// A test after the body that fails under Resume Next leaves the loop, as Next does.
			if (spec.post) ending([], spec.post(), top);
			if (spec.again) this.flat.code(spec.again, -1);
			// The Next of a For Each that cannot store the element leaves the loop.
			if (spec.kind === 'For' && spec.pre) ending([], spec.pre(), body);
			else if (!spec.post) this.flat.jump(top);
		}
		this.loops.pop();
		this.flat.label(end);
		if (cleanup.length > 0) {
			this.flat.code(cleanup, -1);
			if (!spec.unprotected) this.finalizer.push(...cleanup);
		}
		if (frame.past) this.flat.label(frame.past);
	}

	exitLoop(kind: 'Do' | 'For'): void {
		const loop = [...this.loops].reverse().find((l) => l.kind === kind);
		if (!loop) throw new LowerError(`Exit ${kind} not within ${kind}`, null);
		this.flat.jump(loop.end);
	}

	leaves(loops: number): void {
		const outer = this.loops.at(-loops);
		if (!outer) return;
		// (Past what closes a For Each: its array stays locked.)
		outer.past ??= this.flat.fresh('past');
		this.flat.push({ k: 'left', target: outer.past });
	}

	exitProc(): void {
		this.flat.push({ k: 'exit', value: this.exitValue() });
	}
}
