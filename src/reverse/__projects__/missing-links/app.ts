// Object variables that an optional chain or a lookup leaves without an object.
class T {
	kids = new Map<string, T>();
	next?: T;
	constructor(readonly v: number) {}
}
class H {
	cur: T | undefined;
	old: T | null = null;
	m = new Map<string, T>();
	step(k: string) {
		this.cur = this.cur?.kids.get(k);
		this.old = this.m.get(k) ?? null;
		return this.cur;
	}
}
export function main(): void {
	const a = new T(1),
		b = new T(2);
	a.kids.set('b', b);
	a.next = b;
	let t: T | undefined = a;
	t = t?.kids.get('b');
	console.log(t?.v);
	t = t?.kids.get('b');
	console.log(t?.v, t === undefined);
	t = a.kids.get('zz');
	console.log(t);
	t = a;
	t = t?.next?.next;
	console.log(t);
	const h = new H();
	h.cur = a;
	console.log(h.step('b')?.v, h.step('b'), h.step('b'), h.old);
	h.m.set('q', a);
	h.step('q');
	console.log(h.old?.v);
	let u: T | undefined;
	for (const k of ['b', 'x']) {
		u = a.kids.get(k);
		console.log(u ? u.v : 'no');
	}
	const f = (k: string): T | undefined => a.kids.get(k);
	t = f('no');
	console.log(t);
	[t, u] = [u, a];
	console.log(t, u.v);
}
