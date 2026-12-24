// What takes the values of a generator one at a time: loops, next(), spread, destructuring, yield*.
function* naturals(from = 1): Generator<number> {
	let n = from;
	while (true) yield n++;
}
function* take<T>(count: number, values: Iterable<T>): Generator<T> {
	let i = 0;
	for (const v of values) {
		if (i++ >= count) return;
		yield v;
	}
}
function* noisy(): Generator<string> {
	console.log('start');
	yield 'a';
	console.log('middle');
	yield 'b';
	console.log('end');
}
function* fib(): Generator<number> {
	let [a, b] = [0, 1];
	for (;;) {
		yield a;
		[a, b] = [b, a + b];
	}
}
function* guarded(): Generator<number> {
	try {
		yield 1;
		yield 2;
		yield 3;
	} finally {
		console.log('closed');
	}
}
function* talk(): Generator<string, string, string> {
	const name = yield 'name?';
	const age = yield `age of ${name}?`;
	return name + ' is ' + age;
}
class Node2 {
	constructor(public value: number, private left: Node2 | null = null, private right: Node2 | null = null) {}
	*[Symbol.iterator](): Generator<number> {
		if (this.left) yield* this.left;
		yield this.value;
		if (this.right) yield* this.right;
	}
}
export function main(): void {
	for (const n of naturals()) {
		if (n > 3) break;
		console.log(n);
	}
	console.log([...take(3, naturals(10))].join(','), [...take(2, [7, 8, 9])].join(','));
	for (const s of noisy()) console.log('got', s);
	const [x, y, z, w] = fib();
	console.log(x, y, z, w);
	for (const g of guarded()) {
		console.log(g);
		if (g === 2) break;
	}
	const t = talk();
	console.log(t.next().value);
	console.log(t.next('Ann').value);
	const last = t.next('30');
	console.log(last.value, last.done);
	console.log(t.next().done);
	const tree = new Node2(5, new Node2(2, new Node2(1)), new Node2(8));
	console.log([...tree].join(' '));
	for (const v of tree) console.log(v);
}
