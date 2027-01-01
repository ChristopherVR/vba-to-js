class B {
	private hs: (() => void)[] = [];
	on(h: () => void): void {
		this.hs.push(h);
	}
	fire(): void {
		this.hs.forEach((h) => h());
	}
}
class W {
	n = 0;
	constructor(b: B) {
		this.tick = this.tick.bind(this);
		b.on(this.tick);
		b.on(this.tock.bind(this));
		b.on(() => this.tick());
	}
	tick(): void {
		this.n++;
	}
	tock(): void {
		this.n += 10;
	}
}
export function handlers(): void {
	const b = new B();
	const w = new W(b);
	b.fire();
	b.fire();
	console.log(w.n);
	const t: Record<string, () => void> = { a: w.tick, b: w.tock.bind(w) };
	t.a!();
	t['b']!();
	console.log(w.n);
}
