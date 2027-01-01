export type Cell = { readonly row: number; readonly col: number };
export type Expr =
	| { kind: 'num'; value: number }
	| { kind: 'ref'; cell: Cell }
	| { kind: 'range'; from: Cell; to: Cell }
	| { kind: 'call'; name: FunctionName; args: Expr[] }
	| { kind: 'op'; op: '+' | '-' | '*' | '/'; left: Expr; right: Expr };
export const FUNCTIONS = {
	SUM: (xs: number[]) => xs.reduce((a, b) => a + b, 0),
	MAX: (xs: number[]) => Math.max(...xs),
	COUNT: (xs: number[]) => xs.length,
	AVG: (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length,
};
export type FunctionName = keyof typeof FUNCTIONS;
export const isFunction = (s: string): s is FunctionName => Object.hasOwn(FUNCTIONS, s);
export const nameOf = ({ row, col }: Cell) => `${String.fromCharCode(65 + col)}${row + 1}`;
export const cellOf = (s: string): Cell => ({
	col: s.charCodeAt(0) - 65,
	row: Number(s.slice(1)) - 1,
});
export class CellError extends Error {
	override name = 'CellError';
	constructor(readonly code: '#REF' | '#CYCLE' | '#NAME' | '#DIV/0') {
		super(code);
	}
}
