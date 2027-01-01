class P {
	#x: number;
	private constructor(x: number) {
		this.#x = x;
	}
	static of(x: number) {
		const p = new P(x);
		p.#x += 1;
		return p;
	}
	static add(...ps: P[]) {
		return new P(ps.reduce((s, p) => s + p.#x, 0));
	}
	static #n = 0;
	static next() {
		return ++P.#n;
	}
	private twice() {
		return this.#x * 2;
	}
	static dbl(p: P) {
		return p.twice();
	}
	toJSON() {
		return { x: this.#x };
	}
}
class Q {
	protected v = 1;
	protected static make() {
		const q = new Q();
		q.v = 5;
		return q;
	}
	static get one() {
		return Q.make();
	}
	show() {
		return this.v;
	}
}
class R extends Q {
	static hi() {
		const r = new R();
		r.v = 8;
		return r.show() + Q.one.show();
	}
}
export function main(): void {
	console.log(JSON.stringify(P.add(P.of(1), P.of(2))), P.next(), P.next(), P.dbl(P.of(4)), R.hi());
	console.log(P.of(6) instanceof P, String(P.dbl(P.add(P.of(1)))));
}
