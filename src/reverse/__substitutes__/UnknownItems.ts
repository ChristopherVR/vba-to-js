// Items of values whose kind is not known, and variables that start as null.
enum T {
	A,
	B = 4,
}
export function main(): void {
	const t: T = T.B;
	console.log(T[t]![0], T[4], T[t].length, 'xyz'[1]);
	const s: string | undefined = 'abc';
	console.log(s![0], s?.[1], s[2]);
	const n: string | null = 'q' as string | null;
	if (n) console.log(n[0]);
	const u: any = { xs: [1, 2, [3, 4]], s: 'hey', o: { 1: 'one', k: 'v' } };
	console.log(u.xs[0], u.xs[2][1], u.s[1], u.o[1], u.o['k'], u.xs[7]);
	u.xs[0] = 5;
	u.xs[1]++;
	u.xs[2][0] += 10;
	u.o[2] = 'two';
	console.log(u.xs, u.o[2]);
	const i: any = 1;
	console.log(u.xs[i], u.s[i]);
	delete u.o[1];
	console.log(Object.keys(u.o).length);
	[u.xs[0], u.xs[1]] = [u.xs[1], u.xs[0]];
	console.log(u.xs[0], u.xs[1]);
	const f = (x: any) => x[0];
	console.log(f('ab'), f([7, 8]), f([]));
	const words = 'the quick fox'.split(' ');
	console.log(words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' '));
	const cap = (w?: string) => (w ? w[0]!.toUpperCase() + w.slice(1) : '');
	console.log(cap('ann'), cap());
	let cur = null;
	cur = 'a';
	if (cur === 'b') console.log('no');
	console.log(cur, cur !== 'b');
	let last;
	console.log(last === 1);
	last = 1;
	console.log(last === 1);
}
