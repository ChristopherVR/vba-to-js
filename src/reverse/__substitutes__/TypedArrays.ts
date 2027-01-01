// Typed arrays as lists of numbers: what is stored is made to fit (300 is 44 in a Uint8Array), and
// sort() goes by number.
const TABLE = new Uint32Array(256).map((_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c;
});
const crc = (s: string): number => {
	let c = -1;
	for (let i = 0; i < s.length; i++) c = TABLE[(c ^ s.charCodeAt(i)) & 255]! ^ (c >>> 8);
	return (c ^ -1) >>> 0;
};
function one(): void {
	console.log(crc('123456789').toString(16), TABLE[1], TABLE.length);
	const i8 = new Int8Array(3);
	i8[0] = 200;
	i8[1]! -= 129;
	i8[2]!++;
	console.log(i8.join());
	const f = Float32Array.of(0.75, 0.5);
	f[1]! *= 0.5;
	console.log(f[0], f[1]);
	const c = new Uint8ClampedArray([300, -5, 1.5, 2.5]);
	console.log(c.join());
	const u = Uint16Array.from([1, 2], (x) => x * 40000);
	console.log(
		u.join(),
		Array.from(u, (x) => x + 1),
	);
}
class Grid {
	private readonly cells: Uint8Array;
	readonly w: number;
	constructor(
		w: number,
		readonly h: number,
	) {
		this.w = w;
		this.cells = new Uint8Array(w * h);
	}
	set(x: number, y: number, v: number): void {
		this.cells[y * this.w + x] = v;
	}
	at(x: number, y: number): number {
		return this.cells[y * this.w + x] ?? -1;
	}
	row(y: number): number[] {
		return [...this.cells.subarray(y * this.w, (y + 1) * this.w)];
	}
	*[Symbol.iterator]() {
		yield* this.cells;
	}
}
function knap(ws: number[], vs: number[], cap: number): number {
	const dp: Int32Array[] = Array.from({ length: ws.length + 1 }, () => new Int32Array(cap + 1));
	for (let i = 1; i <= ws.length; i++)
		for (let c = 0; c <= cap; c++) {
			dp[i]![c] = dp[i - 1]![c]!;
			if (c >= ws[i - 1]!)
				dp[i]![c] = Math.max(dp[i]![c]!, dp[i - 1]![c - ws[i - 1]!]! + vs[i - 1]!);
		}
	return dp[ws.length]![cap]!;
}
function two(): void {
	const g = new Grid(3, 2);
	g.set(1, 1, 255);
	console.log(g.at(1, 1), g.at(9, 9));
	g.set(0, 1, 513);
	console.log(g.row(1), [...g].length);
	console.log(knap([1, 3, 4, 5], [1, 4, 5, 7], 7));
	const a = new Float64Array([10, 9, 1, 100]);
	a.sort();
	console.log(a.join());
	const b = new Uint8Array(6);
	b.set([1, 2, 3]);
	b.set(b.slice(0, 2), 4);
	console.log(b.join(), b.indexOf(3), b.byteLength, Int16Array.BYTES_PER_ELEMENT);
	const counts = new Uint32Array(3);
	for (const x of [2, 0, 2]) counts[x]!++;
	console.log(
		counts.join(),
		Math.max(...counts),
		counts.reduce((p, c) => p + c),
	);
}
function fill(a: Uint8Array, v: number): void {
	for (let i = 0; i < a.length; i++) a[i] = v + i;
}
function enc(s: string): Uint8Array {
	const out = new Uint8Array(s.length);
	for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
	return out;
}
const hex = (b: Uint8Array) =>
	Array.from(b)
		.map((x) => x.toString(16).padStart(2, '0'))
		.join('');
function three(): void {
	const a = new Uint8Array(4);
	fill(a, 254);
	console.log(a.join(), hex(enc('Hi~')), hex(a));
	const m = new Map<string, Uint8Array>([['x', enc('abc')]]);
	console.log(
		m.get('x')![1],
		a.every((x) => x < 256),
		a.slice(-2).join(),
		a.slice().sort().join(),
	);
	let bits = 0;
	const w = new Uint32Array(2);
	w[1]! |= 1 << 31;
	for (let v of w) for (; v; v &= v - 1) bits++;
	console.log(bits, w[1]);
	const k = 300;
	const s = new Set(new Uint8Array([k, k, 1]));
	console.log(s.size);
}
class Bits {
	static of(...ns: number[]) {
		const b = new Bits();
		ns.forEach((n) => b.add(n));
		return b;
	}
	#w = new Uint32Array(2);
	add(n: number) {
		this.#w[n >> 5]! |= 1 << (n & 31);
		return this;
	}
	has(n: number) {
		return (this.#w[n >>> 5]! & (1 << (n & 31))) !== 0;
	}
	get count() {
		let c = 0;
		for (let w of this.#w) for (; w; w &= w - 1) c++;
		return c;
	}
}
export function main(): void {
	one();
	two();
	three();
	const b = Bits.of(1, 31, 40, 1);
	console.log(b.has(31), b.has(32), b.count);
}
