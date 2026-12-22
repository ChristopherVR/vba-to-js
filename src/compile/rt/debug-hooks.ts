// The seam between the runtime and an optional debugger (`debugger/`). The services know only
// these types, so a program without a debugger, and a standalone module, carry none of its code.
import type { MaybePromise, Ref } from 'vba-interpreter/runtime';

/** A procedure's activation as generated code sees it (`$df`). */
export interface DebugFrameHook {
	/** Before the statement at a pause point: whether the run should pause there. */
	at(point: number): boolean;
	/** The pause `at` or `after` asked for. */
	pause(): MaybePromise<void>;
	/** After a call: whether a `Debug.Assert` failed in it. */
	after(): boolean;
	leave(): void;
}

export interface DebugHooks {
	/** The run in progress is debugged: `Stop` pauses instead of ending it. */
	readonly active: boolean;
	/** `$.dbg(procedure, refs, values)`: a procedure begins. */
	enter(
		procedure: number,
		refs: () => readonly Ref[],
		values: () => readonly unknown[],
	): DebugFrameHook;
	/** `$.dbgDef(values, refs)`: the program's names, for watches. */
	define(values: () => readonly unknown[], refs: () => readonly Ref[]): void;
	/** `$.dbgArg(ref, vt, class, checked)`: a ByRef argument whose type is only known when it runs. */
	argument(
		ref: Ref,
		vt: number,
		className: string | undefined,
		checked: boolean,
	): MaybePromise<Ref>;
	/** Marks a reference generated code made: reading it runs no host code. */
	own<T extends Ref>(ref: T): T;
	/** A run or a host callback starts, and ends. */
	begin(): void;
	end(): void;
	/** `Debug.Assert` failed and the ordinary sink was told. */
	assertion(): void;
	dispose(): void;
}
