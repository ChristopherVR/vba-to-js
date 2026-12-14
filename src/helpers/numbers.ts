/** Carries the original VBA literal spelling for reverse translation. */
export function numericLiteral(value: number, _spelling: string): number {
	return value;
}

/** Correct intermediate rounding in constant arithmetic. Keep edits to the TS expression. */
export function foldedDouble(expression: number, native: number | null, folded: number): number {
	const matches = native === null ? !Number.isFinite(expression) : expression === native;
	return matches ? folded : expression;
}
