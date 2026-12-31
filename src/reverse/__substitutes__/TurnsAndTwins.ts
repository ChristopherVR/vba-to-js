// Callbacks written in place, whose variables start again each time; texts, maps and sets taken apart by
// position; names that differ only in case; a method called print beside Debug.Print.
const TITLE = 'T';
const title = (s: string): string => TITLE + s;
let count = 1;
function Count(): number {
	return count++;
}
class Printer {
	out: string[] = [];
	print(s: string): this {
		this.out.push(s);
		return this;
	}
	set(k: string): this {
		return this.print(k + '!');
	}
}
export function main(): void {
	const p = new Printer();
	['a', 'b'].forEach((x) => p.set(x));
	['c'].forEach((x) => p.print(x).set(x));
	console.log(p.out, title('x'), Count(), count);
	const sums = [[1, 2], [3], []].map((xs) => {
		let n = 0;
		let any = false;
		let last: number | undefined;
		let s = '';
		for (const x of xs) {
			n += x;
			any = true;
			last = x;
			s += x;
		}
		return [n, any, last, s];
	});
	console.log(sums);
	[1, 2].forEach((x) => {
		const seen: number[] = [];
		let k: { a: number } | null = null;
		if (x === 1) {
			k = { a: 1 };
			seen.push(x);
		}
		console.log(x, seen, k);
	});
	const [a, b = 'z', ...rest] = 'héy😀!';
	console.log(a, b, rest);
	const [x1 = 'none'] = '';
	console.log(x1);
	const [first, second] = new Set([5, 6, 7]);
	const [[k1, v1]] = new Map([['q', 1]]) as unknown as [[string, number]];
	console.log(first, second, k1, v1);
	const [m] = new Map([['q', 1]]);
	console.log(m);
	for (const [h, ...t] of ['ab', 'cde']) console.log(h, t.join(''));
	const f = ([c]: string): string => c ?? '?';
	console.log(f('xy'), f(''));
	const caps = 'one two'.split(' ').map(([h = '', ...t]) => h.toUpperCase() + t.join(''));
	console.log(caps);
	const mm = new Map<number, string[]>([
		[1, ['a']],
		[2, []],
	]);
	mm.forEach((v, k) => {
		let n = 0;
		for (const _ of v) n++;
		console.log(k, n);
	});
}
