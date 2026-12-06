// One procedure of the support module: its VBA text (a tab is one level of indentation) and the
// procedures of the module it calls, which are written with it.

export interface SupportProcedure {
	/** What the procedure calls in this module. */
	readonly uses: readonly string[];
	readonly lines: readonly string[];
}

export const P = (uses: readonly string[], text: string): SupportProcedure => ({
	uses,
	lines: text.split('\n'),
});
