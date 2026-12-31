// A tuple spread into parameters is its items, evaluated once.
type Point = [number, number];
class Shape {
	constructor(
		readonly x: number,
		readonly y: number,
	) {}
	at(p: Point): string {
		return this.moved(...p);
	}
	moved(dx: number, dy: number): string {
		return `${this.x + dx},${this.y + dy}`;
	}
}
function both(a: number, b: number, c = 7): number {
	return a * 100 + b * 10 + c;
}
function where(n: number): Point {
	console.log('where', n);
	return [n, n + 1];
}
function twice(run: (a: number, b: string) => void, args: [number, string]): void {
	run(...args);
	run(...args);
}
export function main(): void {
	const p: Point = [1, 2];
	const q = [3, 4] as const;
	console.log(both(...p), both(...q), both(...p, 5));
	const s = new Shape(...p);
	console.log(s.at([10, 20]), s.moved(...q));
	const all: Point[] = [
		[5, 6],
		[7, 8],
	];
	for (const t of all) console.log(both(...t));
	console.log(both(...all[1]!), both(...where(3)), new Shape(...where(4)).x);
	twice((a, b) => console.log(a, b), [1, 'x']);
	console.log(
		all.map((t) => both(...t)),
		Math.max(...p),
	);
}
