// return() and throw() through yield*, a finally with a yield, private and static generators.
function* inner(): Generator<string, string, unknown> {
	try {
		yield 'i1';
		yield 'i2';
	} catch (e) {
		console.log('inner caught ' + (e as Error).message);
		yield 'recovered';
	} finally {
		console.log('inner finally');
	}
	return 'ret';
}
function* outer(): Generator<string, void, unknown> {
	const r = yield* inner();
	console.log('got ' + r);
	yield 'o';
}
function* tidy(): Generator<number> {
	try {
		yield 1;
		yield 2;
	} finally {
		console.log('a');
		yield 99;
		console.log('b');
	}
}
class Tree {
	#kids: Tree[] = [];
	private secret = 's';
	constructor(public name: string) {}
	add(t: Tree): Tree {
		this.#kids.push(t);
		return this;
	}
	*#walk(d: number): Generator<string> {
		yield this.secret + d + this.name;
		for (const k of this.#kids) yield* k.#walk(d + 1);
	}
	*[Symbol.iterator](): Generator<string> {
		yield* this.#walk(0);
	}
	static *range(n: number): Generator<number> {
		let i = 0;
		while (true) {
			if (i >= n) return;
			yield i++;
		}
	}
}
export function main(): void {
	const g = outer();
	console.log(g.next().value);
	console.log(g.throw(new Error('boom')).value);
	console.log(g.next().value);
	console.log(g.next().done);
	const t = tidy();
	t.next();
	const r = t.return(7 as never);
	console.log(r.value, r.done);
	console.log(t.next().done);
	const tree = new Tree('r').add(new Tree('x').add(new Tree('y'))).add(new Tree('z'));
	for (const s of tree) console.log(s);
	for (const n of Tree.range(3)) console.log(n);
	const [a, , c = 5] = Tree.range(2);
	console.log(a, c);
}
