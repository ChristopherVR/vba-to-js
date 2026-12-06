// The line table: generated code stores the index of the statement it runs in `$c.ln`, and the
// runtime reads the entry to say where a run error happened.

/** Where one statement of the VBA source is. */
export interface LineEntry {
	readonly module: string;
	/** The procedure the statement is in ('' at module level). */
	readonly procedure: string;
	readonly line: number;
	readonly column: number;
}
