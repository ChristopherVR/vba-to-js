// Control flow around a yield, each generator stopping where it is until the next value is asked for.
function* walk(rows: number[][], stop: number): Generator<string, number, void> {
	let seen = 0;
	outer: for (const row of rows) {
		for (const cell of row) {
			if (cell === 0) continue outer;
			if (cell === stop) break outer;
			seen++;
			switch (cell % 3) {
				case 0:
					yield 'three ' + cell;
					break;
				// @ts-expect-error falling through is what this case is for
				case 1:
					yield 'one ' + cell;
				default:
					yield 'other ' + cell;
			}
		}
		yield 'row';
	}
	return seen;
}
function* outerGen(): Generator<string, void, void> {
	const n = yield* walk([[1, 2, 0, 9], [3, 4], [7, 8]], 8);
	yield 'seen ' + n;
	let k = 3;
	do {
		k--;
		if (k === 1) continue;
		yield 'k' + k;
	} while (k > 0);
	for (const key in { a: 1, b: 2 }) yield key;
	for (const [name, size] of new Map([['x', 1], ['y', 2]])) yield `${name}${size}`;
	for (const c of 'hi') yield c;
}
function* tries(fail: boolean): Generator<string, string, void> {
	try {
		yield 'in';
		if (fail) throw new Error('bad');
		yield 'ok';
	} catch (e) {
		yield 'caught ' + (e as Error).message;
	} finally {
		yield 'finally';
		console.log('cleanup');
	}
	yield 'after';
	return 'ret';
}
function* nested(): Generator<number, void, void> {
	for (let i = 0; i < 3; i++) {
		try {
			try {
				if (i === 1) continue;
				yield i;
				if (i === 2) return;
			} finally {
				console.log('inner', i);
			}
		} finally {
			console.log('outer', i);
		}
	}
}
function* pairs(): Generator<string, void, number> {
	console.log('sum', (yield 'a') + (yield 'b'));
	const list = [yield 'c', 5, yield 'd'];
	console.log(list.join('+'));
	const flag = (yield 'e') > 3 ? yield 'big' : yield 'small';
	console.log(flag);
	let t = 10;
	t += yield 't';
	console.log(t);
	while ((yield 'more') !== 0) console.log('again');
}
function* closures(): Generator<number, void, void> {
	const fns: (() => number)[] = [];
	let total = 0;
	const add = (n: number): void => {
		total += n;
	};
	for (let i = 0; i < 3; i++) {
		fns.push(() => i * 10);
		add(i);
		yield total;
	}
	for (const f of fns) yield f();
	yield [1, 2, 3].map((x) => x * total).reduce((a, b) => a + b, 0);
}
export function main(): void {
	for (const s of outerGen()) console.log(s);
	for (const s of tries(true)) console.log(s);
	for (const s of tries(false)) {
		console.log(s);
		if (s === 'ok') break;
	}
	for (const n of nested()) console.log(n);
	const p = pairs();
	const sends = [1, 2, 3, 4, 5, 6, 7, 1, 0];
	let r = p.next();
	for (const s of sends) {
		if (r.done) break;
		console.log(r.value);
		r = p.next(s);
	}
	console.log(r.done);
	for (const c of closures()) console.log(c);
	const it = nested();
	console.log(it.next().value);
	const back = it.return(undefined);
	console.log(back.done, it.next().done);
	const w = tries(false);
	w.next();
	console.log(w.throw(new Error('thrown')).value);
	console.log(w.next().value, w.next().value, w.next().value, w.next().done);
	try {
		const q = nested();
		q.next();
		q.throw(new Error('out'));
	} catch (e) {
		console.log((e as Error).message);
	}
}
