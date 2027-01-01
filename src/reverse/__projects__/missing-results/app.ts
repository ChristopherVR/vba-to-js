class E {
	constructor(readonly id: number) {}
}
interface R {
	get(id: number): E | undefined;
}
class Held implements R {
	rows: E[] = [];
	get(id: number) {
		return this.rows.find((r) => r.id === id);
	}
}
class Fresh implements R {
	get(id: number) {
		return id ? new E(id) : undefined;
	}
}
abstract class B {
	abstract one(n: number): E | null;
}
class B1 extends B {
	one(n: number) {
		return n ? new E(n) : null;
	}
}
export function main(): void {
	const rs: R[] = [new Held(), new Fresh()];
	for (const r of rs) {
		const e = r.get(3);
		const f = r.get(0);
		console.log(e === undefined, e?.id ?? 'none', f === undefined, f);
	}
	const b: B = new B1();
	const x = b.one(0);
	const y = b.one(2);
	console.log(x === null, y?.id, x);
}
