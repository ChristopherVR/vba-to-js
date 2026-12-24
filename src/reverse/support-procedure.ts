// One procedure of the support module: its VBA text (a tab is one level of indentation) and the
// procedures of the module it calls, which are written with it.

export interface SupportProcedure {
	/** What the procedure calls in this module. */
	readonly uses: readonly string[];
	readonly lines: readonly string[];
	/** Variables of the module the procedures share, written before the first of them. */
	readonly declares?: readonly string[];
}

export const P = (
	uses: readonly string[],
	text: string,
	declares?: readonly string[],
): SupportProcedure => ({
	uses,
	lines: text.split('\n'),
	...(declares && { declares }),
});
