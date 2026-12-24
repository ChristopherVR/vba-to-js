// The order of evaluation in conditions, loops, switch, closures, generators and async functions.

let trace = '';
function mark(s: string, v: number): number {
	trace += s;
	return v;
}
function flush(): string {
	const t = trace;
	trace = '';
	return t;
}

function pick(list: number[]): string {
	let i = 0;
	return `${list[i]}${list[++i]}${i}`;
}

function kind(n: number): string {
	let k = n;
	switch (k) {
		case k++:
			return `same ${k}`;
		default:
			return 'never';
	}
}

function find(n: number): string {
	let k = 0;
	let out = '';
	switch (n) {
		case ++k:
			out += 'one';
			break;
		case ++k:
		case mark('x', 7):
			out += 'then';
			break;
		case ++k:
			out += 'three';
			break;
		default:
			out += 'none';
	}
	return `${out} ${k} ${flush()}`;
}

function* counter(): Generator<number, number, number> {
	let i = 1;
	const got = i + (yield i) + i++;
	yield got + i;
	const pair = [i, i++, i];
	yield* pair;
	return i + (yield i++) + i;
}

async function later(v: number): Promise<number> {
	mark(`<${v}>`, v);
	return v;
}

async function sum(): Promise<string> {
	let i = 1;
	const total = i + (await later(i++)) + i;
	const parts = [i, await later((i = 5)), i];
	return `${total} ${parts.join()} ${flush()}`;
}

export async function main(): Promise<void> {
	console.log(pick([3, 4]), kind(2), find(1), find(2), find(3), find(4));
	if (mark('l', 1) < mark('r', 2) && mark('a', 1) + mark('b', 1) === 2) console.log(flush());
	let i = 0;
	while (i < 5 && i++ < 3) {
		if (i === 2) continue;
		console.log('while', i, i * 2);
	}
	console.log(i);
	let n = 0;
	do {
		if (n === 1) continue;
		console.log('do', n);
	} while (n++ < 2 && i > 0);
	const xs = [4, 5, 6, 0, 9];
	for (let k = 0, v = xs[k]!; (v = xs[k++]!) !== 0; ) console.log('for', k, v);
	for (let k = 0; k < 3; xs[k++] = k) console.log(xs[k]);
	console.log(xs.join());
	let c = 10;
	const bump = (): number => ++c;
	console.log(c, bump(), c, c + bump() * c);
	const twice = (f: () => number): number => f() * 100 + f();
	console.log(c, twice(() => c++), c);
	console.log(xs.map((v, k) => v + c++ - c + k).join(), c);
	const g = counter();
	console.log(g.next(0).value, g.next(10).value, g.next(0).value, g.next(0).value);
	console.log(g.next(0).value, g.next(0).value, g.next(100).value);
	console.log(await sum());
	const o: { n: number; list?: number[] } = { n: 1 };
	console.log(o.n, o.list?.push(o.n++), o.n);
	o.list = [1];
	console.log(o.n, o.list?.push(o.n++), o.n, o.list.join());
}
