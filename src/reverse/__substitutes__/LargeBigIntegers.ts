// BigInts of any size, their bit operators, and text in other bases.
function fact(n: bigint): bigint { return n <= 1n ? 1n : n * fact(n - 1n); }
function gcd(a: bigint, b: bigint): bigint { while (b) { [a, b] = [b, a % b]; } return a; }
function powmod(b: bigint, e: bigint, m: bigint): bigint {
	let r = 1n;
	b %= m;
	while (e > 0n) {
		if (e & 1n) r = (r * b) % m;
		b = (b * b) % m;
		e >>= 1n;
	}
	return r;
}
export function main(): void {
	programs();
	console.log(String(fact(30n)), fact(50n).toString(), `${fact(25n)}`);
	console.log(String(2n ** 200n), (2n ** 128n - 1n).toString(16), (2n ** 70n).toString(2), (12345678901234567890123456789012n).toString(36));
	console.log(String(0xffffffffffffffffffffffffffffffffn), String(0b1011n), String(0o777n), String(1_000n));
	console.log(String(-7n / 2n), String(-7n % 2n), String(7n / -2n), String((-7n) >> 1n), String(-1n >> 100n), String(1n << 100n), String(5n << -1n));
	console.log(String(0xf0f0f0f0f0f0f0f0f0f0f0f0f0n & 0xffn), String(-1n & 0xffffffffffffffffffffffffffn), String(-5n | 3n), String(-5n ^ 12n), String(~5n), String(~-6n));
	console.log(String(BigInt.asIntN(8, 255n)), String(BigInt.asUintN(8, -1n)), String(BigInt.asUintN(64, -1n)), String(BigInt.asIntN(64, 2n ** 63n)), String(BigInt.asUintN(0, 5n)));
	console.log(2n > 1, 2n == (2 as any), 1n < 1.5, 10n ** 30n > 1e30, 10n ** 30n === 10n ** 30n, (2n - 2n) ? 'y' : 'n', 10n ** 40n > 5, 3 >= 3n);
	console.log(Number(2n ** 64n) === 2 ** 64, Number(2n ** 53n + 1n) === 2 ** 53, Number(-(3n ** 60n)) === -(3 ** 60));
	console.log(String(BigInt('123456789012345678901234567890')), String(BigInt(1e21)), String(BigInt('0xff')), String(BigInt(' 42 ')), String(BigInt(true as any)));
	console.log(String(gcd(fact(30n), 2n ** 100n)), String(powmod(3n, 1000n, 10n ** 30n + 7n)));
	let x = 1n;
	for (let i = 1n; i <= 40n; i++) x *= i;
	console.log(String(x), typeof x);
	x++;
	x -= 2n;
	console.log(String(x), String(-x), x.toString().length);
	const m = new Map<bigint, string>();
	m.set(5n, 'five');
	console.log(m.get(5n), m.has(6n));
	const xs = [3n, 10n ** 35n, -4n];
	xs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
	console.log(xs.map((v) => String(v)).join(','));
	switch (x) { case 5n: console.log('five'); break; default: console.log('other'); }
	try { console.log(String(BigInt('abc'))); } catch { console.log('bad'); }
	try { console.log(String(BigInt(1.5))); } catch { console.log('bad'); }
	try { console.log(String(5n / (x - x))); } catch { console.log('zero'); }
}

const MASK = (1n << 64n) - 1n;
const PRIME = 0x100000001b3n;
let calls = 0n;
class Acc {
	total = 0n;
	constructor(private readonly step: bigint = 1n) {}
	add(n: bigint | number): this { this.total += BigInt(n) * this.step; calls++; return this; }
	get digits(): number { return this.total.toString().length; }
}
function fnv(s: string): bigint {
	let h = 0xcbf29ce484222325n;
	for (let i = 0; i < s.length; i++) { h ^= BigInt(s.charCodeAt(i)); h = (h * PRIME) & MASK; }
	return h;
}
function isqrt(n: bigint): bigint {
	if (n < 2n) return n;
	let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
	while (true) { const y = (x + n / x) >> 1n; if (y >= x) return x; x = y; }
}
const fib = (n: number): bigint => { let a = 0n, b = 1n; for (let i = 0; i < n; i++) [a, b] = [b, a + b]; return a; };
export function programs(): void {
	console.log(fnv('hello').toString(16), String(isqrt(10n ** 60n)), String(fib(200)));
	const a = new Acc(10n ** 20n).add(5).add(7n ** 30n);
	console.log(String(a.total), a.digits, String(calls));
	const xs = [1n, 2n ** 100n, 3n];
	console.log(String(xs.reduce((p, q) => p + q, 0n)), xs.map((x) => x * 2n).join(), xs.filter((x) => x > 2n).length, xs.includes(3n), xs.indexOf(2n ** 100n));
	const r: { id: bigint; n: number } = { id: 2n ** 70n, n: 1 };
	r.id += 1n;
	console.log(`${r.id}`, r.id > 5, r.id === 2n ** 70n + 1n, [2n ** 65n, 7n].join('+'));
	const seen = new Set<string>();
	seen.add((2n ** 90n).toString()); console.log(seen.has(String(2n ** 90n)));
	const big = 10n ** 40n;
	console.log(big ? 'yes' : 'no', !big, big && 1, typeof big, big === big, big !== 1n, -big < 0n, big % 7n === 4n);
	let v: bigint | null = null;
	v = v ?? 5n ** 50n;
	console.log(String(v), Number(v) > 1e30, Number.isInteger(Number(3n)), Math.max(Number(4n), 2));
	let k = 2n; k **= 100n; k -= 1n; k /= 3n; k |= 1n << 120n; k <<= 3n; k >>= 1n; k %= 10n ** 35n; k--;
	console.log(String(k), String(BigInt(9007199254740991) + 2n), String(BigInt('0b101') + BigInt('0o17') + BigInt('')));
	const n: any = 5n; console.log(n + 1n === 6n, n * 2n);
	try { console.log(String((2n ** 80n) + (1 as any))); } catch { console.log('mix'); }
	console.log(String((-5n) ** 3n), (255n).toString(16), (-255n).toString(2), String(0n * -1n), String(-(2n ** 96n)));
}
