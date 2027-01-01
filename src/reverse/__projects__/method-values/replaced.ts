class Counter {
	n = 0;
	constructor(private step: number) {}
	inc(by = 1): number {
		this.n += by * this.step;
		return this.n;
	}
	get(): number {
		return this.n;
	}
	show(a: string, b?: number): string {
		return a + this.n + (b ?? '-');
	}
	hi(): void {
		console.log('hi' + this.n);
	}
}
interface Api {
	inc(by?: number): number;
	get(): number;
	name: string;
}
function make(name: string): Api {
	let n = 0;
	return {
		name,
		inc(by = 1) {
			n += by;
			return n;
		},
		get: () => n,
	};
}
export function replaced(): void {
	const a = make('z');
	const old = a.inc;
	a.inc = (by = 1) => old(by * 10);
	console.log(a.inc(), a.inc(2), a.get());
	const c = new Counter(1);
	const o = c.inc.bind(c);
	c.inc = (k = 1) => {
		console.log('call', k);
		return o(k);
	};
	console.log(c.inc(3), c.n);
}
