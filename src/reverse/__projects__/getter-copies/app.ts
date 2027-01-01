// Functions made in callbacks at the top of a file, and lists that a getter copies or hands out.
const names = ['a', 'b'] as const;
const loggers: Record<string, (m: string) => string> = Object.fromEntries(
	names.map((n, i) => [n, (m: string) => n + i + m]),
);
const adders = [1, 2].map((n) => (x: number) => x + n);
const table = { rows: [1, 2].map((r) => ({ id: r, double: () => r * 2 })) };
class Bag {
	#xs = [3, 1, 2];
	get sorted(): number[] {
		return [...this.#xs].sort();
	}
	get big() {
		return this.#xs.filter((x) => x > 1);
	}
	get raw(): number[] {
		return this.#xs;
	}
}
export function main(): void {
	console.log(
		loggers['a']!('x'),
		loggers.b!('y'),
		adders.map((f) => f(10)).join(),
		table.rows[1]!.double(),
	);
	const b = new Bag();
	b.sorted.push(9);
	console.log(b.sorted.reverse().join(), b.big.pop(), b.big.length, b.sorted.join());
	b.raw.push(7);
	console.log(b.raw.join());
}
