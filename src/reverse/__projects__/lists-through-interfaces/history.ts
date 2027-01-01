interface Cmd {
	run(): void;
	undo(): void;
}
class Add implements Cmd {
	constructor(
		private readonly xs: number[],
		private readonly v: number,
	) {}
	run() {
		this.xs.push(this.v);
	}
	undo() {
		this.xs.pop();
	}
}
class Hist {
	private readonly done: Cmd[] = [];
	go(c: Cmd) {
		c.run();
		this.done.push(c);
	}
	back() {
		this.done.pop()?.undo();
	}
}
export function history(): void {
	const xs: number[] = [];
	const h = new Hist();
	h.go(new Add(xs, 1));
	h.go(new Add(xs, 2));
	console.log(xs);
	h.back();
	console.log(xs, xs.length);
	h.go(new Add(xs, 9));
	xs.push(7);
	h.back();
	console.log(xs);
}
