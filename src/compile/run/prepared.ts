// What a compiled program needs at run time, as plain data: the compiler works it out once
// (`prepare`), and `instantiate` builds a runnable program from it and the generated body, either
// in the same process (`compileProgram`) or later, inside a standalone module the compiler wrote
// (`compileToModule`), where no compiler or parser is loaded.
import type { VbaProcedure, VbaProgramDiagnostic } from 'vba-interpreter/exec';
import type { DebugField, DebugTable } from '../abi/debug-table';
import type { LineEntry } from '../abi/line-table';

/** `DebugTable` as JSON holds it. */
export interface PreparedDebug extends Omit<DebugTable, 'classes'> {
	readonly classes: readonly (readonly [string, readonly DebugField[]])[];
}

export interface PreparedProgram {
	readonly diagnostics: readonly VbaProgramDiagnostic[];
	/** Line table: generated code's `$c.ln` indexes it. */
	readonly lines: readonly LineEntry[];
	readonly procedures: readonly VbaProcedure[];
	/** Whether generated code tracks object lifetimes (Class_Terminate). */
	readonly lifetimes: boolean;
	/** Of a debug build: what its debugger reads. */
	readonly debug?: PreparedDebug;
	/** Per module (lower-case name), the compile error that keeps it from running. */
	readonly moduleErrors: Readonly<Record<string, VbaProgramDiagnostic>>;
	/**
	 * Per procedure (`module.procedure`, lower case), the compile error that keeps it from running
	 * (null: none). A name not listed falls back to its module's error.
	 */
	readonly blocking: Readonly<Record<string, VbaProgramDiagnostic | null>>;
}

/** The key of a procedure in {@link PreparedProgram.blocking}. */
export const procedureKey = (module: string, procedure: string): string =>
	`${module}.${procedure}`.toLowerCase();
