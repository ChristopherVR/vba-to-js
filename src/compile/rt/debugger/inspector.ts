// Looking into a paused run: every variable of a frame with one level of its contents, expressions
// evaluated in the frame's scope, and assignments to its variables. Unlike the snapshot, `evaluate`
// and `assign` run program and host code, inside the paused run and within its limits.
// Breakpoints and steps are off meanwhile.
import { isTrappable, VbaCompileError, VbaStop } from 'vba-interpreter/exec';
import { toVbaError, typeNameOf, VbaAbort } from 'vba-interpreter/runtime';
import type { ActiveFrame } from './frame';
import type { DebugInspector, DebugMember, DebugResult, DebugValue } from './types';
import type { ValueReader } from './values';
import type { WatchKind, WatchRunner } from './watch-runner';

/** Most evaluations one pause takes, so a runaway debugger cannot queue without bound. */
const MAX_REQUESTS = 1024;
const MAX_VARIABLES = 256;
const EMPTY_RESULT: DebugValue = Object.freeze({ vt: 0, typeName: 'Empty', value: null });

export class PauseInspector implements DebugInspector {
	private open = true;
	private requests = 0;
	private tail: Promise<unknown> = Promise.resolve();
	private fatal: { error: unknown } | undefined;
	/** The evaluations that have yet to answer. */
	pending = 0;

	constructor(
		private readonly stack: readonly ActiveFrame[],
		private readonly reader: ValueReader,
		private readonly watches: WatchRunner,
	) {}

	variables(frame = 0): readonly DebugMember[] {
		const f = this.frame(frame);
		if (!f) return Object.freeze([]);
		const names = f.procedure.variables.slice(0, MAX_VARIABLES);
		return Object.freeze(
			names.map((name, i) =>
				Object.freeze({
					name,
					...this.reader.describe(this.reader.stored(f.refs[i] as (typeof f.refs)[number])),
				}),
			),
		);
	}

	evaluate(expression: string, frame = 0): Promise<DebugResult> {
		return this.request(expression, frame, 'value');
	}

	assign(statement: string, frame = 0): Promise<DebugResult> {
		return this.request(statement, frame, 'assign');
	}

	/** Waits for the evaluations asked for; throws what ended the run in one (End, a limit). */
	async settle(): Promise<void> {
		this.open = false;
		await this.tail;
		if (this.fatal) throw this.fatal.error;
	}

	/** The run ends for `error`: what is running stops at its wait, what is queued never starts. */
	async abandon(error: unknown): Promise<void> {
		this.open = false;
		this.fatal ??= { error };
		await this.tail;
	}

	close(): void {
		this.open = false;
	}

	private frame(index: number): ActiveFrame | undefined {
		if (!this.open || !Number.isInteger(index) || index < 0) return undefined;
		return this.stack[this.stack.length - 1 - index];
	}

	private request(text: string, frame: number, kind: WatchKind): Promise<DebugResult> {
		const f = this.frame(frame);
		const refuse = (message: string) => Promise.resolve({ ok: false as const, message });
		if (!f) return refuse('The program is not paused in that procedure');
		if (typeof text !== 'string') return refuse('Syntax error');
		if (++this.requests > MAX_REQUESTS) return refuse('Too many evaluations in one pause');
		this.pending++;
		const answer = this.tail.then(() => this.answer(f, text, kind));
		this.tail = answer.finally(() => this.pending--);
		return answer;
	}

	private async answer(f: ActiveFrame, text: string, kind: WatchKind): Promise<DebugResult> {
		if (this.fatal) return { ok: false, message: 'The program has ended' };
		try {
			const value = await this.watches.run(f, text, kind);
			if (typeof value === 'string') return { ok: false, message: value };
			if (kind === 'assign') return { ok: true, result: EMPTY_RESULT };
			return {
				ok: true,
				result: { ...this.reader.describe(value), typeName: typeNameOf(value) },
			};
		} catch (e) {
			if (e instanceof VbaCompileError) return { ok: false, message: e.diagnostic.message };
			if (!isTrappable(e)) {
				this.fatal = { error: e };
				const ended = e instanceof VbaStop || (e instanceof VbaAbort && e.reason === 'end');
				return {
					ok: false,
					message: ended ? 'The program has ended' : String((e as Error).message),
				};
			}
			const error = toVbaError(e);
			if (error instanceof VbaAbort) return { ok: false, message: error.message };
			return { ok: false, number: error.number, message: error.description };
		}
	}
}
