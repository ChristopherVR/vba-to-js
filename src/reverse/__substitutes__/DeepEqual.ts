// The keys, values and entries of values of any kind: records, lists and objects of classes.
class Point {
	private readonly secret = 3;
	tags: string[] = ['t'];
	constructor(
		public x: number,
		public next: Point | null = null,
	) {}
	sum(): number {
		return this.x + this.secret;
	}
}

function equal(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
	if (Array.isArray(a) !== Array.isArray(b)) return false;
	const keys = Object.keys(a);
	return (
		keys.length === Object.keys(b).length && keys.every((k) => equal((a as any)[k], (b as any)[k]))
	);
}

function clone(v: any): any {
	if (typeof v !== 'object' || v === null) return v;
	if (Array.isArray(v)) return v.map(clone);
	const out: any = {};
	for (const k in v) out[k] = clone(v[k]);
	return out;
}

function paths(v: any, at = ''): string[] {
	if (typeof v !== 'object' || v === null) return [`${at}=${v}`];
	return Object.entries(v).flatMap(([k, x]) => paths(x, at ? `${at}.${k}` : k));
}

const size = (v: any): number => Object.values(v).length;

export function main(): void {
	console.log(equal({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), equal([1], { 0: 1 }));
	console.log(
		equal({ a: 1 }, { a: 1, b: 2 }),
		equal(null, {}),
		equal([1, 2], [1, 3]),
		equal('a', 'a'),
	);
	const p = new Point(1, new Point(2));
	console.log(equal(p, new Point(1, new Point(2))), equal(p, new Point(1)), p.sum());
	console.log(clone({ list: [new Point(5)], n: null }));
	console.log(paths({ a: [1, { b: 2 }], c: null, d: { e: 'x' } }), paths(new Point(7)));
	console.log(size([1, 2, 3]), size({ a: 1 }), size(p));
	const xs = ['p', 'q'];
	console.log(Object.keys(xs), Object.values(xs), Object.entries(xs));
}
