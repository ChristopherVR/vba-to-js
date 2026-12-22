// The debugger's public shapes: those of vba-interpreter's `createInterpreter`, declared here
// because this package does not import the interpreter.
import type { VbaStackFrame } from 'vba-interpreter/exec';

export interface DebugBreakpoint {
	readonly module: string;
	/** 1-based physical source line, not a VBA line number label. */
	readonly line: number;
}

export type DebugCommand = 'continue' | 'stepInto' | 'stepOver' | 'stepOut' | 'stop';

export interface DebugRunSettings {
	/** Pause at the first statement of each run. */
	readonly breakOnEntry?: boolean;
	/** Up to 1,024 module and source line pairs. */
	readonly breakpoints?: readonly DebugBreakpoint[];
}

/** The `debugger` option of `compileProgram`. */
export interface ProgramDebugger extends DebugRunSettings {
	/** Called while the run is parked. The run's deadline and cancellation still apply. */
	readonly onPause: (
		pause: DebugPause,
		/** Variables, watches and edits of the paused run. */
		inspector?: DebugInspector,
	) => DebugCommand | Promise<DebugCommand>;
	/**
	 * Sampled once at the start of a top-level run or event. Return overrides for the static
	 * settings, or undefined to run without debugging.
	 */
	readonly settings?: () => DebugRunSettings | undefined;
	/** A cheap synchronous interrupt check at each executable statement. */
	readonly shouldPause?: () => boolean;
	/**
	 * Accepted for hosts that also use the interpreter. Every pause of a compiled program can wait
	 * for its command, so none is marked `synchronous` or deferred.
	 */
	readonly deferSynchronous?: boolean;
}

export interface DebugLocal {
	readonly name: string;
	/** VBA VarType. Date is a serial number, wide integers and decimals are exact text. */
	readonly vt: number;
	readonly value: number | string | boolean | null;
	readonly truncated?: true;
	/** Last byte of an odd-length binary string. */
	readonly tailByte?: number;
}

/** A value of a paused program: its text or number, or one level of a container's members. */
export interface DebugValue {
	/** VBA VarType; an array has 8192 added to its element's. */
	readonly vt: number;
	readonly typeName: string;
	/** As in {@link DebugLocal}; null for objects, arrays and records. */
	readonly value: DebugLocal['value'];
	readonly truncated?: true;
	readonly tailByte?: number;
	/** The elements of an array, the fields of a record or of an object of a class module. */
	readonly members?: readonly DebugMember[];
	readonly membersTruncated?: true;
}

/** A named {@link DebugValue}: a variable, a field, or an element (`(1, 2)`). */
export interface DebugMember extends DebugValue {
	readonly name: string;
}

export interface DebugFrame extends VbaStackFrame {
	readonly locals: readonly DebugLocal[];
	readonly localsTruncated?: true;
}

export interface DebugPause {
	readonly reason: 'entry' | 'breakpoint' | 'pause' | 'step' | 'stop' | 'assert';
	/** Innermost frame first. */
	readonly stack: readonly DebugFrame[];
	readonly stackTruncated?: true;
	/** Only from the interpreter: the command is required immediately. */
	readonly synchronous?: true;
	/** Only from the interpreter: where a deferred synchronous pause came from. */
	readonly deferredFrom?: VbaStackFrame;
}

/** What an evaluation gave, or why it gave nothing: a compile error has no `number`. */
export type DebugResult =
	| { readonly ok: true; readonly result: DebugValue }
	| { readonly ok: false; readonly number?: number; readonly message: string };

/**
 * Looks into and changes a paused run. It works until the debugger sends its command; frames are
 * counted as in `DebugPause.stack`, from 0 for the innermost one.
 */
export interface DebugInspector {
	/** Every variable of a frame, containers with their first members. Runs no code. */
	variables(frame?: number): readonly DebugMember[];
	/** The value of an expression in the frame's scope. It may call the program and the host. */
	evaluate(expression: string, frame?: number): Promise<DebugResult>;
	/** Runs one assignment in the frame's scope: `x = 5`, `Set o = Nothing`, `a(1).Name = "x"`. */
	assign(statement: string, frame?: number): Promise<DebugResult>;
}
