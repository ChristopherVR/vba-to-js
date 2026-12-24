// What a host can give a compiled program beyond the executor contract's options: the objects
// behind UserForms, document events it queues while a macro waits on it, and external data types
// for plain Basic. The names and rules are the interpreter's, so a host can swap the two.
import type { VbaProgram } from 'vba-interpreter/exec';
import type { MaybePromise, Value, VbaObject } from 'vba-interpreter/runtime';

/** A compiled program: the executor contract's, which also takes chained host events. */
export interface HostedProgram extends VbaProgram {
	/** `takeHostEvents` may chain events (`HostEvent.next`) while a statement waits. */
	readonly supportsHostEventContinuation: true;
	/** The `debugger` option can pause its runs: false for a standalone module compiled without it. */
	readonly supportsDebugger: boolean;
}

/** A document notification produced by an asynchronous host statement. */
export interface HostEvent {
	/** The document module whose handler runs. */
	readonly module: string;
	readonly event: string;
	readonly args: readonly Value[];
	/** A named event source on the document, for example a form control (`OK` for `OK_Click`). */
	readonly prefix?: string;
	/** Waits for another notification before the original statement returns. */
	readonly next?: () => Promise<HostEvent | undefined>;
}

export interface HostOptions {
	/**
	 * Document modules whose UserForm_Initialize runs on first use, once per reset. Each needs a
	 * document object of type UserForm.
	 */
	readonly lazyUserForms?: readonly string[];
	/**
	 * Closes a form after UserForm_QueryClose accepted `Unload`. Answers whether it was visible, so
	 * UserForm_Deactivate can run before its state is dropped.
	 */
	readonly unloadUserForm?: (module: string, form: VbaObject) => MaybePromise<boolean>;
	/**
	 * The object behind each instance of a form module (`kind: 'form'`): its members (`Show`,
	 * `Caption`, the controls) complete the instance's, and the events it raises run the module's
	 * handlers (`Click` runs UserForm_Click, `OK_Click` the handler of the control OK). Undefined
	 * for a form that only runs as code. `form` is the instance itself.
	 */
	readonly createUserForm?: (
		module: string,
		form: VbaObject,
	) => MaybePromise<VbaObject | undefined>;
	/**
	 * Exact external type names available to plain Basic's New. Each synchronous factory supplies a
	 * fresh data object.
	 */
	readonly dataStructs?: Readonly<Record<string, () => VbaObject>>;
	/** The most data structures one run may create (default 4096). */
	readonly maxDataStructs?: number;
	/**
	 * The most objects of the project's classes one run may make (default 10 million): one more is
	 * error 7. In a project with a Class_Terminate, terminated objects do not count.
	 */
	readonly maxObjects?: number;
	/**
	 * Takes the document events waiting after a statement that waited on the host, before the next
	 * statement runs. They share the run's time, step and depth limits.
	 */
	readonly takeHostEvents?: () => readonly HostEvent[];
}
