// More of collections: closures, Object-typed, base classes, unknown receivers, fields that hold one.
class Bag extends Set<number> {
	constructor(items?: Iterable<number>) { super(items); }
	union2(o: Bag): Bag { const b = new Bag(this); for (const x of o) b.add(x); return b; }
	get sum(): number { let s = 0; this.forEach((x) => { s += x; }); return s; }
}
class LimitedMap<K, V> extends Map<K, V> {
	#max: number;
	constructor(max: number) { super(); this.#max = max; }
	override set(k: K, v: V): this {
		if (this.size >= this.#max && !this.has(k)) { const first = [...this.keys()][0]!; this.delete(first); }
		return super.set(k, v);
	}
}
class Path extends Array<string> {
	constructor(...parts: string[]) { super(...parts); }
	override toString(): string { return '/' + this.join('/'); }
	child(p: string): Path { return new Path(...this, p); }
	each(): string { let out = ''; for (let i = 0; i < this.length; i++) out += this[i]!.length; return out; }
}
class Nums extends Array<number> {}
class Holder { m = new LimitedMap<string, number>(2); path = new Path('a'); }
const shared = new Bag([1]);
function lazy(p: Path): () => number { return () => p.length + p[0]!.length; }
export function main(): void {
	const a = new Bag([1, 2, 2]);
	const b = a.union2(new Bag([3]));
	console.log(a.size, b.size, b.sum, b.has(3));
	const m = new LimitedMap<string, number>(2);
	m.set('a', 1); m.set('b', 2); m.set('c', 3);
	console.log([...m.keys()].join(), m.get('c'), m.get('a') === undefined);
	const h = new Holder();
	h.m.set('k', 5);
	h.path.push('b');
	console.log(h.m.get('k'), h.path.length, h.path[1], h.path.toString(), `${h.path}`);
	const p = h.path.child('c');
	p[0] = 'zz';
	console.log(p.toString(), h.path.toString(), p.each(), lazy(p)());
	shared.add(4);
	console.log(shared.size, shared.sum);
	const n = new Nums(3);
	console.log(n.length, new Nums(1, 2).length, new Nums().length);
	const list: Path[] = [new Path('x', 'y'), new Path('q')];
	for (const q of list) console.log(q.length, q.join('+'));
	console.log(list.map((q) => q.length).join(), new Map([...m]).size, new Set(a).size);
	const copy = [...p];
	copy.push('n');
	console.log(copy.length, p.length, p.indexOf('c'), p.includes('a'), p.slice(1).join());
	m.clear();
	console.log(m.size, 1);
}
