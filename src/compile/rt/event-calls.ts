// Calls of event handlers by name: a UserForm's lifecycle events, the events its host object
// raises, and document events a host queued. They are entry points outside the call graph the
// compile gate followed, so each asks whether a compile error blocks its handler first.
import { VbaCompileError, isTrappable, type VbaProgramDiagnostic } from 'vba-interpreter/exec';
import type { MaybePromise, Ref, Value } from 'vba-interpreter/runtime';
import type { LateArg, LateProc } from './adapt';
import type { ClassInstance } from './classes';
import type { ErrorFlow } from './errors';
import { isP } from './promise';

/** A Sub that can handle an event, with how many arguments it takes. */
export interface Handler {
	readonly name: string;
	readonly params: number;
	readonly proc: LateProc;
}

export type Blocking = (module: string, procedure: string) => VbaProgramDiagnostic | null;

export class EventCalls {
	/** Why a procedure cannot run (the loader attaches the compile gate's answers). */
	blocking: Blocking = () => null;

	constructor(private readonly errors: ErrorFlow) {}

	/** Runs `h` on `self`; events may pass more arguments than the handler declares. */
	run(h: Handler, self: ClassInstance, args: readonly LateArg[]): MaybePromise<Value> {
		const blocked = this.blocking(self.cls.options.name, h.name);
		if (blocked) throw new VbaCompileError(blocked);
		return h.proc(args.slice(0, h.params), self);
	}

	/**
	 * Runs a handler whose errors are unhandled: no On Error of the code that raised the event traps
	 * one that leaves it, as in Office.
	 */
	unhandled<T>(work: () => MaybePromise<T>): MaybePromise<T> {
		const mark = (e: unknown): never => {
			if (isTrappable(e) && typeof e === 'object' && e !== null) this.errors.untrappable.add(e);
			throw e;
		};
		try {
			const r = work();
			return isP(r) ? r.catch(mark) : r;
		} catch (e) {
			return mark(e);
		}
	}

	/** `events.fire` of a connected object: `find` gives the handler of a lower-case event name. */
	fire(
		find: (event: string) => Handler | undefined,
		self: ClassInstance,
		enter: <T>(work: () => MaybePromise<T>, halted: T) => MaybePromise<T>,
	): (event: string, args: readonly Ref[]) => MaybePromise<void> {
		return (event, args) => {
			const h = find(event.toLowerCase());
			if (!h) return undefined;
			return enter(
				() =>
					this.unhandled(() => {
						const r = this.run(h, self, args);
						return isP(r) ? r.then(() => undefined) : undefined;
					}),
				undefined,
			);
		};
	}
}
