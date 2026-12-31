// Namespaces, bit flags, labels, a tag that reads the raw texts and a counter.
const enum Flag {
	None = 0,
	Lit = 1 << 0,
	Open = 1 << 1,
	Seen = 1 << 2,
	All = Lit | Open | Seen,
}
namespace Geometry {
	export interface Point {
		x: number;
		y: number;
	}
	export const origin: Point = { x: 0, y: 0 };
	export function dist(a: Point, b: Point = origin): number {
		return Math.hypot(a.x - b.x, a.y - b.y);
	}
}
function primes(max: number): number[] {
	const out: number[] = [];
	outer: for (let i = 2; i <= max; i++) {
		for (const p of out) {
			if (p * p > i) break;
			if (i % p === 0) continue outer;
		}
		out.push(i);
	}
	return out;
}
function cost(kind: string, n: number): number {
	let c = 0;
	switch (kind) {
		// @ts-expect-error falling through is what this case is for
		case 'gold':
			c += 10;
		// @ts-expect-error falling through is what this case is for
		case 'silver':
			c += 5;
		case 'bronze':
			c += n;
			break;
		case 'free':
			return 0;
		default:
			c = -1;
	}
	return c * 2;
}
function tag(strings: TemplateStringsArray, ...vals: unknown[]): string {
	return strings.raw.map((s, i) => s + (i < vals.length ? `<${String(vals[i])}>` : '')).join('');
}
const counter = (() => {
	let n = 0;
	return {
		inc: (by = 1) => (n += by),
		reset() {
			const old = n;
			n = 0;
			return old;
		},
		get value() {
			return n;
		},
	};
})();
export function main(): void {
	let f: Flag = Flag.Lit;
	f |= Flag.Seen;
	console.log(f, (f & Flag.Open) !== 0, f & ~Flag.Lit, f ^ Flag.All, Flag.All);
	console.log(
		primes(40).join(' '),
		['gold', 'silver', 'bronze', 'free', 'tin'].map((k) => cost(k, 3)),
	);
	console.log(
		Geometry.dist({ x: 3, y: 4 }),
		Geometry.dist({ x: 1, y: 1 }, { x: 1, y: 3 }),
		tag`a${1}b${'x'}c`,
	);
	counter.inc();
	counter.inc(5);
	console.log(counter.value, counter.reset(), counter.value);
	let i = 0,
		s = '';
	do {
		s += i++ % 2 ? 'b' : 'a';
	} while (i < 5);
	console.log(s, i, void 0, typeof null, 7 >>> 1, -7 >> 1, -1 >>> 28, 2 ** 10);
	const o = { a: 1, b: 2, c: 3 };
	delete (o as { b?: number }).b;
	for (const k in o) s += k;
	console.log(s, 'a' in o, 'b' in o, Object.keys(o).length);
}
