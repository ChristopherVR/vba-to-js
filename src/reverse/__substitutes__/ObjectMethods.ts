// Object literals whose methods share variables with the function around them.
interface Counter { inc(): void; total(): number; }
function make(start: number): Counter {
	let n = start;
	return {
		inc() { n++; },
		total() { return n; },
	};
}
function pair() {
	let a = 1, b = 'x';
	const o = {
		bump() { a += 2; b += a; return b; },
		get both() { return b + a; },
		set first(v: number) { a = v; },
	};
	a = 10;
	b = 'y';
	return [o.bump(), o.both, a, b].join(' ');
}
function list(): string {
	const items: string[] = [];
	const seen = new Map<string, number>();
	const log = {
		size: 0,
		add(s: string) { items.push(s); seen.set(s, items.length); this.size = items.length; return log.size; },
		last() { return items[items.length - 1]; },
	};
	log.add('p');
	items.push('q');
	items[0] = 'r';
	log.add('s');
	return items.join(',') + log.last() + log.size + seen.get('s');
}
function loops(): string {
	const all: { get(): number }[] = [];
	for (let i = 0; i < 3; i++) {
		let k = i * 10;
		const o = { get() { return i + k; } };
		all.push(o);
		k++;
	}
	let out = '';
	for (const o of all) out += o.get() + ';';
	return out;
}
function late(limit: number): number {
	const o = { test(v: number) { return v > limit && v < top; } };
	let top = 100;
	limit = 5;
	const r = (o.test(6) ? 1 : 0) + (o.test(200) ? 10 : 0);
	top = 300;
	return r + (o.test(200) ? 10 : 0);
}
class Host {
	private hits = 0;
	watch() {
		let calls = 0;
		const outer = this.hits;
		const w = { hit() { calls++; return calls + outer; } };
		w.hit();
		this.hits = calls;
		return w.hit() + calls;
	}
}
function nested(): string {
	let depth = 0;
	const a = {
		open() {
			depth++;
			const inner = { close() { depth--; return depth; } };
			return inner.close() + depth;
		},
	};
	depth = 5;
	return a.open() + '/' + depth;
}
function withClosure(): number {
	let t = 0;
	const add = (v: number) => { t += v; };
	const o = { add2(v: number) { add(v); t += v; } };
	add(1);
	o.add2(10);
	return t;
}
const tally = { count: 0, up() { tally.count++; return tally.count; } };
export function main(): void {
	const c = make(3);
	c.inc();
	c.inc();
	console.log(c.total());
	console.log(pair());
	console.log(list());
	console.log(loops());
	console.log(late(50));
	console.log(new Host().watch());
	console.log(nested());
	console.log(withClosure());
	tally.up();
	console.log(tally.up(), tally.count);
}
