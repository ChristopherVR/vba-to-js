// What a debug build tells the debugger about itself, as plain data: its pause points, the
// variables of each procedure in the order their references are given, and the fields of its classes.

/** Where a run can pause: a source statement, or the condition of an ElseIf, Case or loop. */
export interface DebugPoint {
	readonly line: number;
	readonly column: number;
	/** A `Stop` statement: it always pauses. */
	readonly stop?: true;
}

export interface DebugProcedure {
	readonly module: string;
	readonly procedure: string;
	/** Parameters, the result, locals, then Static variables. */
	readonly variables: readonly string[];
	/**
	 * The VarType each variable is declared with: 12 for a Variant, 9 for Object, -9 for a class,
	 * 0 for an array, a record or a String of a fixed length.
	 */
	readonly types: readonly number[];
	/** It has `Me`, the first of the frame's values. */
	readonly me?: true;
	/** Its constants, in lower case, which hide the fields of the class. */
	readonly constants?: readonly string[];
	/** Its module says Option Compare Text. */
	readonly compareText?: true;
}

/** A module-level variable of a class module, as its instances hold it. */
export interface DebugField {
	readonly name: string;
	readonly key: string;
	readonly repr: 'raw' | 'value' | 'array';
	/** Its VarType; an array's is its elements'. */
	readonly vt: number;
	/** Declared As New: reading it can make its object. */
	readonly isNew?: true;
}

export interface DebugTable {
	/** Indexed by the numbers generated code passes to `$df.at`. */
	readonly points: readonly DebugPoint[];
	/** Indexed by the numbers generated code passes to `$.dbg`. */
	readonly procedures: readonly DebugProcedure[];
	/** By lower-case class name. */
	readonly classes: ReadonlyMap<string, readonly DebugField[]>;
}
