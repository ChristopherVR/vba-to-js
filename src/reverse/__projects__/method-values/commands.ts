abstract class Cmd {
	abstract run(x: number): number;
	undo?(x: number): number;
	get label(): string {
		return this.constructor.name;
	}
	then(next: Cmd): Cmd {
		const self = this;
		return new (class extends Cmd {
			run(x: number): number {
				return next.run(self.run(x));
			}
		})();
	}
}
class Add extends Cmd {
	constructor(private n: number) {
		super();
	}
	run(x: number): number {
		return x + this.n;
	}
	override undo(x: number): number {
		return x - this.n;
	}
}
class Mul extends Cmd {
	constructor(private n: number) {
		super();
	}
	run(x: number): number {
		return x * this.n;
	}
}
export function commands(): void {
	const cs: Cmd[] = [new Add(2), new Mul(5)];
	console.log(cs.map((c) => c.run.bind(c)).reduce((v, f) => f(v), 1));
	console.log(
		cs
			.filter((c) => c.undo)
			.map((c) => c.label)
			.join(),
		cs[0]!.then(cs[1]!).run(3),
	);
	for (const c of cs) if (c.undo) console.log(c.undo(10));
	const fs = new Map(cs.map((c) => [c.label, c.run.bind(c)] as const));
	console.log(fs.get('Mul')!(4), [...fs.keys()].join());
	console.log(cs[1]!.undo?.(3), typeof cs[1]!.undo);
}
