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
}

/** A module-level variable of a class module, as its instances hold it. */
export interface DebugField {
	readonly name: string;
	readonly key: string;
	readonly repr: 'raw' | 'value' | 'array';
	/** Its VarType; an array's is its elements'. */
	readonly vt: number;
}

export interface DebugTable {
	/** Indexed by the numbers generated code passes to `$df.at`. */
	readonly points: readonly DebugPoint[];
	/** Indexed by the numbers generated code passes to `$.dbg`. */
	readonly procedures: readonly DebugProcedure[];
	/** By lower-case class name. */
	readonly classes: ReadonlyMap<string, readonly DebugField[]>;
}
