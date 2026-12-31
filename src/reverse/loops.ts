// Loops on the way back. `for (i = a; i <= b; i++)` is `For i = a To b`, with the bounds the
// translator hoisted into constants (`const last = n * 2`) put back; `for (x of c)` and
// `for (k in o)` are `For Each` (see substitutes/iteration.ts); `while` and `do ... while` are
// `Do` loops (`while (!(c))` is `Do Until c`). A `for` that has no `For` form is written as a
// `Do While` with its update at the end of the body.
//
// `break` is `Exit For` or `Exit Do` where that leaves the right loop, and `continue`, a labelled
// `break` or `continue`, and a `break` inside a `Select Case` are a `GoTo` to a label the loop
// writes where the jump lands. A loop test that needs statements first (its prelude) is
// written as `Do`, the prelude, and `If Not test Then Exit Do`.
import type * as B from '@babel/types';
import { jumpText, type LoopFrame } from './frames';
import type { StatementWriter } from './statements';
import { ForHeader } from './for-header';
import { atom, PREC, wrap, type Out } from './syntax';
import { mentions } from './walk';
import type { CapturedLine } from './writer';

const isNot = (e: B.Expression): e is B.UnaryExpression & { argument: B.Expression } =>
	e.type === 'UnaryExpression' && e.operator === '!';

/** What runs at the start and end of each turn of a loop body (a closure's variables). */
export interface TurnHooks {
	start?: () => void;
	end?: () => void;
}

export class LoopWriter {
	private readonly header: ForHeader;

	constructor(private readonly st: StatementWriter) {
		this.header = new ForHeader(st);
	}

	private get x() {
		return this.st.x;
	}

	private get w() {
		return this.st.w;
	}

	/**
	 * `const last = ...; const step = ...; for (...)`: the constants hold the bounds VBA evaluates
	 * once; they go back into the `For`. Returns how many statements it took (0: not this pattern).
	 */
	boundsBefore(list: readonly B.Statement[], i: number): number {
		if (this.st.ctx.handwritten) return 0;
		const consts = new Map<string, B.Expression>();
		let j = i;
		for (; j < list.length; j++) {
			const s = list[j] as B.Statement;
			if (s.type !== 'VariableDeclaration' || s.kind !== 'const' || s.declarations.length !== 1)
				break;
			const d = s.declarations[0] as B.VariableDeclarator;
			if (d.id.type !== 'Identifier' || d.id.typeAnnotation || !d.init) break;
			consts.set(d.id.name, d.init);
		}
		const loop = list[j];
		if (consts.size === 0 || loop?.type !== 'ForStatement') return 0;
		const names = new Set(consts.keys());
		const header = [loop.init, loop.test, loop.update];
		const used = [...names].every((n) => mentions(header, new Set([n])));
		if (!used || mentions(loop.body, names) || mentions(list.slice(j + 1), names)) return 0;
		for (let k = i; k < j; k++) this.st.lead(list[k] as B.Statement);
		this.header.withBounds(consts, () => this.loop(loop, null));
		return j - i + 1;
	}

	/** A loop statement (or a labelled statement). */
	loop(s: B.Statement, label: string | null): void {
		switch (s.type) {
			case 'LabeledStatement':
				if (this.st.machine?.matches(s)) return this.st.machine.write(s);
				return this.loop(s.body, s.label.name);
			case 'ForStatement':
				return this.forStatement(s, label);
			case 'ForOfStatement':
				return this.x.sub.iteration.forOf(s, label);
			case 'ForInStatement':
				return this.x.sub.iteration.forIn(s, label);
			case 'WhileStatement':
				return this.whileLoop(s, label);
			case 'DoWhileStatement':
				return this.doWhile(s, label);
			default:
				return this.labelledBlock(s, label);
		}
	}

	/** `name: { ... break name; ... }`: the block, and a label after it for the `break`. */
	private labelledBlock(s: B.Statement, label: string | null): void {
		const frame = this.st.proc.loop('Select', label);
		this.st.proc.loops.push(frame);
		try {
			this.st.lead(s);
			this.st.proc.scoped(() => this.st.list(s.type === 'BlockStatement' ? s.body : [s], false));
		} finally {
			this.st.proc.loops.pop();
		}
		const done = frame.breakLabelUsed;
		if (done) this.st.label(done);
	}

	/**
	 * The loop body, with its frame for `break` and `continue`: the turn's start, the body, the
	 * `continue` label, then `after` (a `for` update) and the turn's end.
	 */
	inside(frame: LoopFrame, body: B.Statement, after?: () => void, turn: TurnHooks = {}): void {
		this.st.proc.loops.push(frame);
		frame.start = this.w.last;
		try {
			this.st.body(body, false, turn.start);
			const cont = frame.continueLabelUsed;
			this.st.nested(() => {
				if (cont) this.st.label(cont);
				turn.end?.();
				after?.();
			});
		} finally {
			this.st.proc.loops.pop();
		}
	}

	/** After a loop's last line: the label a `break` from inside jumps to, if one used it. */
	ended(frame: LoopFrame): void {
		if (frame.oneLine) this.w.fold(frame.start);
		const done = frame.breakLabelUsed;
		if (done) this.st.label(done);
	}

	/** The prelude left for a test, taken out to be written inside the loop. */
	private takePrelude(): CapturedLine[] {
		const p = this.st.proc.prelude;
		this.st.proc.prelude = [];
		return p;
	}

	private forStatement(s: B.ForStatement, label: string | null): void {
		this.st.lead(s);
		this.st.proc.scoped(() => {
			const shape = this.header.shape(s);
			const frame = this.st.proc.loop(shape ? 'For' : 'Do', label);
			const turn = this.x.sub.lambdas.env.loopTurn(s);
			if (!shape) {
				// No For form: `init` then `Do While test ... update ... Loop`.
				if (s.init) this.header.init(s.init, s);
				const test = s.test ? this.test(s.test) : null;
				const pre = this.takePrelude();
				this.st.flush();
				this.w.line(test && pre.length === 0 ? `Do While ${test.text}` : 'Do');
				this.st.ctx.comments.reached(s.loc?.start.line ?? 0);
				const start = (): void => {
					if (pre.length === 0 || !test) return;
					this.w.replay(pre);
					this.w.line(`If Not ${wrap(test, PREC.not)} Then Exit Do`);
				};
				this.inside(
					frame,
					s.body,
					s.update ? () => this.header.update(s.update as B.Expression) : undefined,
					{
						start: () => {
							start();
							turn.start?.();
						},
						...(turn.end ? { end: turn.end } : {}),
					},
				);
				this.w.line('Loop');
				this.ended(frame);
				return;
			}
			if (s.init?.type === 'VariableDeclaration') this.header.init(s.init, s, true);
			// (The declaration may have given the counter a name of its own.)
			const own = s.init?.type === 'VariableDeclaration' ? s.init.declarations[0]?.id : null;
			const counter = own?.type === 'Identifier' ? this.x.name(own.name) : shape.counter;
			this.st.emit(
				`For ${counter} = ${shape.start} To ${shape.end}${shape.step ? ` Step ${shape.step}` : ''}`,
			);
			this.st.ctx.comments.reached(s.loc?.start.line ?? 0);
			this.inside(frame, s.body, undefined, turn);
			this.w.line('Next');
			this.ended(frame);
		});
	}

	/** The test of a loop, which can stand after Not. */
	private test(e: B.Expression): Out {
		return this.x.sub.conditional.truthy(e);
	}

	private whileLoop(s: B.WhileStatement, label: string | null): void {
		this.st.lead(s);
		const t = s.test;
		const frame = this.st.proc.loop('Do', label);
		const forever = t.type === 'BooleanLiteral' && t.value;
		const test = forever ? atom('') : this.test(isNot(t) ? t.argument : t);
		const pre = this.takePrelude();
		const turn = this.x.sub.lambdas.env.loopTurn(s);
		if (forever) this.w.line('Do');
		else if (pre.length > 0) this.w.line('Do');
		else if (isNot(t)) this.w.line(`Do Until ${test.text}`);
		else this.w.line(`Do While ${test.text}`);
		this.st.ctx.comments.reached(s.loc?.start.line ?? 0);
		this.inside(frame, s.body, undefined, {
			start: () => {
				if (pre.length > 0) {
					this.w.replay(pre);
					this.w.line(
						isNot(t)
							? `If ${test.text} Then Exit Do`
							: `If Not ${wrap(test, PREC.not)} Then Exit Do`,
					);
				}
				turn.start?.();
			},
			...(turn.end ? { end: turn.end } : {}),
		});
		this.w.line('Loop');
		this.ended(frame);
	}

	private doWhile(s: B.DoWhileStatement, label: string | null): void {
		this.st.lead(s);
		const frame = this.st.proc.loop('Do', label);
		this.w.line('Do');
		this.st.ctx.comments.reached(s.loc?.start.line ?? 0);
		// `!Err.resumeTest(() => !x)` is `Loop While x`.
		const resumed = isNot(s.test) ? this.x.calls.resumedTest(s.test.argument) : null;
		const t = resumed && isNot(resumed) ? resumed.argument : s.test;
		let tail = '';
		this.inside(
			frame,
			s.body,
			() => {
				const test = this.test(isNot(t) ? t.argument : t);
				if (this.st.proc.prelude.length === 0) {
					tail = `Loop ${isNot(t) ? 'Until' : 'While'} ${test.text}`;
					return;
				}
				this.st.flush();
				this.w.line(
					isNot(t) ? `If ${test.text} Then Exit Do` : `If Not ${wrap(test, PREC.not)} Then Exit Do`,
				);
			},
			this.x.sub.lambdas.env.loopTurn(s),
		);
		this.w.line(tail || 'Loop');
		this.ended(frame);
	}

	/**
	 * `catch (e) { Err.capture(e); break; }`: the loop that a statement leaves when it fails under
	 * Resume Next is written on one line, where VBA goes on after it.
	 */
	leaves(s: B.BreakStatement): boolean {
		const { loops } = this.st.proc;
		const name = s.label?.name;
		const frame = name ? loops.find((f) => f.label === name) : loops.at(-1);
		if (!frame || loops.slice(loops.indexOf(frame)).some((f) => f.kind === 'Select')) return false;
		frame.oneLine = true;
		return true;
	}

	/** `break` or `continue` (labelled or not): `Exit For`, `Exit Do` or a `GoTo`. */
	jump(s: B.BreakStatement | B.ContinueStatement): string[] {
		const kind = s.type === 'BreakStatement' ? 'break' : 'continue';
		const loops = this.st.proc.loops;
		const name = s.label?.name;
		const frame = name
			? [...loops].reverse().find((f) => f.label === name)
			: kind === 'continue'
				? [...loops].reverse().find((f) => f.kind !== 'Select')
				: loops.at(-1);
		if (!frame) {
			this.st.ctx.unsupported(s, `${kind} outside a loop has no VBA form`);
			return [`' (not converted: ${kind})`];
		}
		const before: string[] = [];
		const index = loops.indexOf(frame);
		for (const exit of [...this.st.proc.exits].reverse()) {
			if (exit.depth <= index) continue;
			const lines = exit.jumpOut();
			if (!lines) {
				this.st.ctx.unsupported(
					s,
					`A ${kind} that leaves a try with a finally has no VBA form: set a flag, and test it after the try`,
				);
				return [`' (not converted: ${kind})`];
			}
			before.push(...lines);
		}
		if (kind === 'continue')
			this.st.ctx.substitute(s, 'continue is a GoTo to a label at the end of the loop body');
		const text = jumpText(loops, frame, kind);
		if (kind === 'break' && text.startsWith('GoTo'))
			this.st.ctx.substitute(s, 'This break is a GoTo to a label after the block it leaves');
		return [...before, text];
	}
}
