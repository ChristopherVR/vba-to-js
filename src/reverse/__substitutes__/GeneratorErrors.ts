// Generators that take values into lists, and errors that keep their class.
class Stop extends Error {
	constructor(readonly code: number) {
		super('stop ' + code);
		this.name = 'Stop';
	}
}
class Box {
	readonly items: number[] = [];
	*fill(): Generator<string, number, number> {
		this.items.push(yield 'first');
		this.items[1] = yield 'second';
		return this.items.length;
	}
}
function* grid(rows: number): Generator<number, string, number> {
	const out: number[] = [];
	for (let y = 0; y < rows; y++) {
		out[y] = yield y;
		out.push(yield y + 10);
	}
	return out.join(' ');
}
function* safe(): Generator<string, string, void> {
	try {
		yield 'a';
	} catch (e) {
		yield e instanceof Stop ? `Stop ${e.code}` : (e as Error).name;
	} finally {
		yield 'finally';
	}
	try {
		yield 'b';
	} finally {
		yield 'again';
	}
	return 'end';
}
export function main(): void {
	const box = new Box();
	const f = box.fill();
	f.next();
	f.next(5);
	console.log(f.next(6), box.items);
	const g = grid(2);
	let n = 1;
	let step = g.next();
	while (!step.done) step = g.next(n++);
	console.log(step.value);
	const s = safe();
	console.log(
		s.next().value,
		s.throw(new Stop(3)).value,
		s.next().value,
		s.next().value,
		s.throw(new RangeError('far')).value,
	);
	try {
		s.next();
	} catch (e) {
		console.log(e instanceof RangeError, (e as Error).message, (e as Error).name);
	}
	const t = safe();
	t.next();
	console.log(
		t.throw(new TypeError('no')).value,
		t.return('left').value,
		t.next().value,
		t.next().done,
	);
}
