// The debugger of one run: decides at each pause point whether to stop there, shows the host the
// paused stack and does what it answers. The rules are those of vba-interpreter's debugger.
import { VbaStop } from 'vba-interpreter/exec';
import { VbaAbort, type MaybePromise } from 'vba-interpreter/runtime';
import type { DebugPoint } from '../../abi/debug-table';
import type { RunSlot } from '../guard';
import { isP } from '../promise';
import type { ActiveFrame } from './frame';
import { PauseInspector } from './inspector';
import { failure, type RunSettings } from './settings';
import { snapshot } from './snapshot';
import type { DebugCommand, DebugPause, ProgramDebugger } from './types';
import type { ValueReader } from './values';
import type { WatchRunner } from './watch-runner';
import { LastingRace } from 'vba-interpreter/exec';

/** What a run's debugger works with, the same for every run of a program. */
export interface DebugContext {
	readonly host: ProgramDebugger;
	readonly points: readonly DebugPoint[];
	readonly slot: RunSlot;
	readonly reader: ValueReader;
	readonly watches: WatchRunner;
}

export class RunDebugger {
	/** While a pause waits, and so while a watch runs, nothing pauses. */
	private quiet = false;
	private readonly stack: ActiveFrame[] = [];
	private readonly lines: RunSettings['lines'];
	private entry: boolean;
	private stepDepth = -1;
	private reason: DebugPause['reason'] = 'step';
	private asserted = false;
	private disposed = false;
	private interrupt: ((cause: unknown) => void) | undefined;

	constructor(
		private readonly context: DebugContext,
		settings: RunSettings,
	) {
		this.lines = settings.lines;
		this.entry = settings.entry;
	}

	enter(frame: ActiveFrame): ActiveFrame {
		this.stack.push(frame);
		return frame;
	}

	leave(frame: ActiveFrame): void {
		const at = this.stack.lastIndexOf(frame);
		if (at >= 0) this.stack.splice(at, 1);
	}

	dispose(): void {
		this.disposed = true;
		this.interrupt?.(new VbaAbort('cancel', 'The program was disposed'));
	}

	assertion(): void {
		if (!this.quiet) this.asserted = true;
	}

	/** Whether to pause before the statement at pause point `n`. */
	before(frame: ActiveFrame, n: number): boolean {
		this.context.slot.resume();
		if (this.quiet) return false;
		const previous = frame.point;
		const point = this.context.points[n] as DebugPoint;
		frame.point = point;
		const { entry } = this;
		this.entry = false;
		if (point.stop) return this.because('stop');
		if (entry) return this.because('entry');
		const { host } = this.context;
		if (host.shouldPause && this.notify(() => host.shouldPause?.())) return this.because('pause');
		// A physical breakpoint fires once for a run of colon-separated statements,
		// and again on a backwards branch, even if it returns to that same line.
		if (
			this.lines.size > 0 &&
			(previous?.line !== point.line || previous.column >= point.column) &&
			this.lines.get(frame.procedure.module.toLowerCase())?.has(point.line)
		)
			return this.because('breakpoint');
		return frame.depth <= this.stepDepth && this.because('step');
	}

	/** Assertions report to the ordinary sink before the run pauses, after the statement. */
	after(_frame: ActiveFrame): boolean {
		if (this.quiet || !this.asserted) return false;
		this.asserted = false;
		return this.because('assert');
	}

	/** Pauses for the reason `before` or `after` found. */
	pause(frame: ActiveFrame): MaybePromise<void> {
		this.check();
		const { host, reader, watches } = this.context;
		const data = snapshot(this.stack, this.reason, reader);
		const inspector = new PauseInspector([...this.stack], reader, watches);
		this.quiet = true;
		let command: DebugCommand | Promise<DebugCommand>;
		try {
			command = this.notify(() => host.onPause(data, inspector));
		} catch (e) {
			this.quiet = false;
			inspector.close();
			throw e;
		}
		// Evaluations the host asked for and did not wait for still come before its command.
		if (inspector.pending > 0) command = Promise.resolve(command);
		if (isP(command)) return this.wait(command, frame.depth, inspector);
		this.quiet = false;
		inspector.close();
		return this.resume(command, frame.depth);
	}

	private because(reason: DebugPause['reason']): true {
		this.reason = reason;
		return true;
	}

	/** Runs of the program started from inside a debugger callback queue behind this one. */
	private notify<T>(callback: () => T): T {
		const { slot } = this.context;
		const { computing } = slot;
		slot.computing = false;
		try {
			return callback();
		} catch {
			throw failure();
		} finally {
			slot.computing = computing;
		}
	}

	private check(): void {
		this.context.slot.poll();
		if (this.disposed) throw new VbaAbort('cancel', 'The program was disposed');
	}

	private async wait(
		answer: Promise<DebugCommand>,
		depth: number,
		inspector: PauseInspector,
	): Promise<void> {
		// A Promise of another realm, or any thenable, answers too.
		const pending = Promise.resolve(answer)
			.catch(() => {
				throw failure();
			})
			.then(async (command) => {
				await inspector.settle();
				return command;
			});
		// The guard races the signal and the deadline. Also honour a poll-only cancel source
		// and dispose, even if the debugger never sends a command.
		const cancel = new Promise<never>((_, reject) => {
			this.interrupt = reject;
		});
		const { slot } = this.context;
		slot.breaker = new LastingRace(cancel);
		const timer = setInterval(() => {
			try {
				this.check();
			} catch (error) {
				this.interrupt?.(error);
			}
		}, 50);
		try {
			const command = await slot.halt(Promise.race([pending, cancel]));
			this.resume(command, depth);
		} catch (error) {
			// An evaluation still waiting ends with the run, not in the middle of the next one.
			await inspector.abandon(error);
			slot.resume();
			throw error;
		} finally {
			slot.breaker = undefined;
			inspector.close();
			clearInterval(timer);
			this.interrupt = undefined;
			this.quiet = false;
		}
	}

	private resume(command: DebugCommand, depth: number): void {
		this.check();
		switch (command) {
			case 'continue':
				this.stepDepth = -1;
				return;
			case 'stepInto':
				this.stepDepth = Infinity;
				return;
			case 'stepOver':
				this.stepDepth = depth;
				return;
			case 'stepOut':
				this.stepDepth = depth - 1;
				return;
			case 'stop':
				throw new VbaStop();
			default:
				throw failure();
		}
	}
}
