interface Move {
	run(x: number): number;
	undo?(x: number): number;
}
class Ahead implements Move {
	constructor(private n: number) {}
	run(x: number): number {
		return x + this.n;
	}
	undo(x: number): number {
		return x - this.n;
	}
}
class Twice implements Move {
	run(x: number): number {
		return x * 2;
	}
}
export function optional(): void {
	const cs: Move[] = [new Ahead(2), new Twice()];
	for (const c of cs) {
		if (c.undo) console.log(c.undo(10));
		console.log(c.undo ? 'u' : '-', !!c.undo, c.undo?.(5), typeof c.undo, c.undo === undefined);
	}
}
