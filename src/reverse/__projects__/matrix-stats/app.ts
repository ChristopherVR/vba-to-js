import Matrix, { type Row } from './matrix';
import * as stats from './stats';
import { round as r2 } from './stats';
const attempt = <T>(f: () => T): T | string => {
	try {
		return f();
	} catch (e) {
		return e instanceof RangeError ? `range ${e.message}` : String(e);
	}
};
export function main(): void {
	const a = new Matrix([
			[1, 2],
			[3, 4],
		]),
		b = new Matrix([
			[0, 1, 2],
			[1, 0, 3],
		]);
	console.log(String(a.times(b)));
	console.log(
		`${a.times(2).transposed}`,
		a.determinant(),
		new Matrix([
			[0, 1, 2],
			[1, 0, 3],
			[4, -3, 8],
		]).determinant(),
		String(Matrix.identity(2)) === '1 0\n0 1',
	);
	console.log(
		attempt(() => b.times(b)),
		attempt(() => a.at(2, 0)),
		attempt(() => new Matrix([[1], [1, 2]])),
		attempt(() => a.at(1, 1)),
	);
	const flat = ([] as Row).concat(...b);
	console.log(
		flat,
		stats.sum(flat),
		r2(stats.mean(flat), 3),
		stats.quantile(flat),
		stats.quantile([5, 1, 9], 0.25),
		JSON.stringify({ a, n: null }),
	);
	const h = stats.histogram([1, 4, 5, 9, 12, 14], 5);
	console.log(
		[...h].map(([k, n]) => `${k}:${'*'.repeat(n)}`).join(' '),
		r2(stats.pi),
		r2(stats.e, 1),
	);
	const [[x, y] = [0, 0]] = a;
	console.log(x, y, a.rows * a.cols, [...a].length, a);
}
