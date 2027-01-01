// Objects of classes that may be missing: find, at, pop, optional chains of fields of the class.
class P {
	constructor(
		readonly n: number,
		public next?: P,
	) {}
	up(): void {
		this.n;
	}
}
class Reg {
	private l: P[] = [];
	add(p: P): this {
		this.l.push(p);
		return this;
	}
	by(n: number): P | undefined {
		const hit = this.l.find((p) => p.n === n);
		if (!hit) return undefined;
		return hit;
	}
	last(): P | undefined {
		return this.l.at(-1);
	}
	first(): P | undefined {
		return this.l[0];
	}
	pop(): P | undefined {
		return this.l.pop();
	}
	need(n: number): P {
		const p = this.l.find((x) => x.n === n);
		if (p === undefined) throw new Error('no ' + n);
		return p;
	}
	any(f: (p: P) => boolean): P | null {
		return this.l.find(f) ?? null;
	}
}
export function main(): void {
	const r = new Reg();
	console.log(
		r.by(1),
		r.last(),
		r.first(),
		r.pop(),
		r.any(() => true),
	);
	const p = new P(1);
	r.add(p).add(new P(2, p));
	console.log(
		r.by(1) === p,
		r.by(3) === p,
		r.by(2)?.next === p,
		r.last()?.n,
		r.first() === p,
		r.any((x) => x.n > 1)?.n,
		r.need(2).n,
	);
	try {
		r.need(9);
	} catch (e) {
		console.log((e as Error).message);
	}
	let q: P | undefined = r.by(2);
	while (q) {
		console.log(q.n);
		q = q.next;
	}
	const a = [p].find((x) => x.n === 7);
	console.log(a === undefined, a?.n ?? 'none', typeof a);
	const m = [r.by(5), r.by(1)];
	console.log(
		m.filter(Boolean).length,
		m.map((x) => x?.n),
	);
}
