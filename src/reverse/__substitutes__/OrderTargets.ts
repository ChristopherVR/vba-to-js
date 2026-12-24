// The target of an assignment is worked out before its value, and once.

class Tally {
	counts: number[] = [0, 0, 0, 0];
	log: number[] = [];
	at = 0;
	step(): number {
		this.at += 1;
		return this.at;
	}
	work(v: number): number {
		this.log.push(v);
		return v * 2;
	}
	run(): void {
		this.log.push(this.work(1));
		this.log.push(this.work(2), this.work(3));
		this.counts[this.step()]! += this.step();
		this.counts[this.at] = this.at++;
	}
}

let seen = 0;
function next(): number {
	seen += 1;
	return seen;
}
function reset(v: number): number {
	seen = v;
	return v;
}
function both(n: number): { b: number; c: number } {
	return { b: n + seen, c: n };
}

export function main(): void {
	const xs = [0, 0, 0, 0, 0, 0];
	const ys = [5, 6, 7, 8];
	let i = 0;
	xs[i] = ys[i++]!;
	xs[i++] = i;
	xs[i++]! += i;
	xs[i] = i = 4;
	console.log(xs.join(), i);
	i = 0;
	xs[i++]! += ys[i++]!;
	xs[next()]! += next();
	xs[next()]!++;
	console.log(xs.join(), i, seen);
	console.log((xs[next()] = 9), xs[seen], xs[reset(0)]!++, --xs[next()]!, xs.join());
	i = 1;
	i += i++ + i;
	console.log(i, (i -= (i = 10)), i);
	seen = 5;
	seen += reset(1);
	console.log(seen);
	const o: Record<string, number> = { a: 1, b: 2 };
	let key = 'a';
	o[key] = (key = 'b').length + o[key]!;
	o[key]! += (key = 'a').length;
	console.log(o['a'], o['b'], key);
	const grid = [
		[1, 2],
		[3, 4],
	];
	i = 0;
	grid[i++]![i] = i++;
	grid[i - 1]![0]! += i--;
	console.log(grid.map((r) => r.join()).join(' '), i);
	const p = next(),
		{ b, c } = both(p),
		q = next();
	console.log(p, b, c, q);
	let r = i,
		u = i++,
		v = i;
	console.log(r, u, v);
	(r = i), (u = i++), (v = i);
	console.log(r, u, v);
	xs.push(xs[0]!);
	console.log(xs.push(xs[1]!, xs.length), xs.join());
	const tally = new Tally();
	tally.run();
	console.log(tally.log.join(), tally.counts.join(), tally.at);
	tally.log.push(tally.log.push(7));
	console.log(tally.log.join());
}
