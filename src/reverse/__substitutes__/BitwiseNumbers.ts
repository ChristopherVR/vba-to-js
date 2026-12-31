// Bitwise operators work on 32 bits: a fraction is cut off and what is past them is dropped.
enum PK {
	R = 1 << 0,
	W = 1 << 1,
	X = 1 << 2,
	All = R | W | X,
}
function case1(): string | number {
	const f = 2.7,
		g = -2.7;
	return [
		f | 0,
		f >> 0,
		~f,
		~~f,
		f & 3,
		f ^ 1,
		1 << f,
		f >>> 1,
		g | 0,
		g >> 0,
		~~g,
		g >>> 0,
	].join();
}
function case2(): string | number {
	let h = 0;
	for (const c of 'hello world, again and again') h = ((h << 5) - h + c.charCodeAt(0)) | 0;
	return h;
}
function case3(): string | number {
	let h = 0;
	for (let i = 0; i < 30; i++) {
		h = (h * 31 + i) | 0;
	}
	return h + ',' + (h >>> 0);
}
function case4(): string | number {
	let h = 2166136261;
	for (const c of 'abc') {
		h ^= c.charCodeAt(0);
		h += (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24);
	}
	return h >>> 0;
}
function case5(): string | number {
	return [
		1 << 31,
		1 << 32,
		1 << 33,
		0xffffffff | 0,
		0xffffffff & 0xff,
		0x80000000 >> 1,
		-1 >>> 0,
		5 >> 1,
		-5 >> 1,
		(2 ** 40) | 0,
		4294967297 | 0,
	].join();
}
function case6(): string | number {
	const bit = (n: number, k: number): boolean => (n & (1 << k)) !== 0;
	return [bit(5, 0), bit(5, 1), bit(5, 2), bit(-1, 31), bit(4294967295, 31)].join();
}
function case7(): string | number {
	let x = 10.9;
	x |= 0;
	let y = 7.5;
	y >>= 1;
	let z = 3;
	z <<= 4;
	let w = -1;
	w >>>= 28;
	let v = 6.9;
	v &= 3;
	let u = 5;
	u ^= 3.9;
	return [x, y, z, w, v, u].join();
}
function case8(): string | number {
	const mid = (lo: number, hi: number): number => (lo + hi) >> 1;
	const m2 = (lo: number, hi: number): number => (lo + hi) >>> 1;
	return [mid(3, 6), m2(3, 6), mid(-3, 0), mid(2147483647, 1)].join();
}
function case9(): string | number {
	const rgb = (r: number, g: number, b: number): string =>
		'#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
	const v = 0xff8001;
	return rgb(1, 2, 255) + ((v >> 16) & 255) + ',' + ((v >> 8) & 0xff) + ',' + (v & 0xff);
}
function case10(): string | number {
	let p = PK.R | PK.X;
	p &= ~PK.R;
	return [p, PK.All, (PK.All & PK.W) !== 0, p & PK.X ? 'x' : '-'].join();
}
function case11(): string | number {
	let s = 12345;
	const rnd = (): number => {
		s ^= s << 13;
		s ^= s >>> 17;
		s ^= s << 5;
		return (s >>> 0) / 4294967296;
	};
	return [rnd().toFixed(6), rnd().toFixed(6), rnd().toFixed(6)].join();
}
function case12(): string | number {
	const isOdd = (n: number): boolean => (n & 1) === 1;
	const n = 7;
	let c = 0;
	for (let i = n; i > 0; i >>= 1) c += i & 1;
	return isOdd(3) + ',' + isOdd(4) + ',' + c + (n ^ n) + (true ? 1 : 0);
}
function case13(): string | number {
	const a = 3,
		b = 3;
	const s = +(a === b);
	return s + +true - +false + Number(a > 1) + +(a > 1) * 5;
}
function case14(): string | number {
	const t = true;
	let c = 0;
	c += +t;
	c += Number(t);
	c += t ? 1 : 0;
	const f: boolean = c > 1;
	return c + +f + ~~2.7 + +'3' + +!f;
}
function case15(): string | number {
	const xs = [true, false, true];
	return (
		xs.reduce((n, x) => n + +x, 0) +
		xs.map(Number).join() +
		xs.map((x) => +x).join() +
		xs.filter(Boolean).length
	);
}
export function main(): void {
	console.log(case1());
	console.log(case2());
	console.log(case3());
	console.log(case4());
	console.log(case5());
	console.log(case6());
	console.log(case7());
	console.log(case8());
	console.log(case9());
	console.log(case10());
	console.log(case11());
	console.log(case12());
	console.log(case13());
	console.log(case14());
	console.log(case15());
}
