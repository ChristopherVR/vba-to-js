// Enums whose members are fractions, large numbers, texts and computed values.
enum Rate {
	Low = 0.5,
	High = 1.75,
	Next,
}
enum Big {
	Max = 10000000000,
	One = 1,
}
enum Txt {
	A = `ta`,
	B = 'b' + '1',
	C = <any>'c',
}
enum Mix {
	X = 1 << 3,
	Y = X | 1,
	Z = 'abc'.length,
	W = 2 ** 5,
	N = -1,
	M,
}
enum Cast {
	D = 4 as number,
	E = 5,
}
export function main(): void {
	console.log(Rate.Low * 2, Rate.High, Rate.Next, Rate[0.5]);
	console.log(Big.Max, Big.One);
	console.log(Txt.A, Txt.B, Txt.C);
	console.log(Mix.X, Mix.Y, Mix.Z, Mix.W, Mix.N, Mix.M, Mix[9]);
	console.log(Cast.D, Cast.E);
	defaults();
	let r: Rate = Rate.Low;
	r = Rate.High;
	console.log(r);
}
type Cell = { error?: string; value: number | string | null };
const shown = (c: Cell | undefined): number | string => c?.error ?? c?.value ?? 'none';
export function defaults(): void {
	const cells: Cell[] = [
		{ value: 20 },
		{ value: 'x' },
		{ value: 1, error: 'bad' },
		{ value: null },
	];
	console.log(cells.map((c) => typeof shown(c)).join(), shown(cells[0]) === 20, shown(undefined));
}
