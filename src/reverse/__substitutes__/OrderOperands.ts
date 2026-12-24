// Operands in the order TypeScript evaluates them, when a later one changes what an earlier one read.

class Box {
	items: number[] = [1, 2, 3];
	n = 1;
	log = '';
	private held = 5;
	get level(): number {
		return this.held;
	}
	set level(v: number) {
		this.log += `<${v}>`;
		this.held = v;
	}
	note(s: string): number {
		this.log += s;
		return this.log.length;
	}
	next(): Box {
		this.n += 1;
		return this;
	}
	pair(a: number, b: number): string {
		return `${a}-${b}-${this.n}`;
	}
}

function show(a: string, b: number | undefined, c: number): string {
	return `${a}/${b}/${c}`;
}

function put(list: number[], v: number): number {
	list.push(v);
	return list.length;
}

function first(list: number[], n: number): number {
	list[0] = n;
	return n;
}

let calls = '';
function a(): number {
	calls += 'a';
	return 1;
}
function b(): number {
	calls += 'b';
	return 2;
}
function three(x: number, y: number, z: number): number {
	return x * 100 + y * 10 + z;
}

export function main(): void {
	const box = new Box();
	console.log(box.items.join(), box.items.pop());
	console.log(show(box.items.join(), box.items.pop(), box.items.length));
	let i = 0;
	console.log([i, i++, i, ++i].join());
	const s = box.items.join() + box.items.push(9) + box.items.join();
	console.log(s);
	const o = { n: 1, m: 5 };
	console.log(o.n, o.n++, o.n);
	const xs = [1, 2, 3];
	console.log(xs[0], (xs[0] = 7), xs[0]);
	console.log(`${i} ${i++} ${i} ${(i = 9)} ${i}`);
	// Calls on both sides of one that needs a statement, and calls in arithmetic.
	console.log(three(a(), i++, b()), calls);
	console.log(a() + 10 * b(), a() - b(), calls);
	console.log(i + (i = 2) * i, i);
	// The array itself reaches a function that changes it.
	console.log(put(xs, i++), xs.join(), first(xs, i++), xs.join());
	console.log(xs.length, put(xs, xs.length), xs.length);
	// The object of a method, an object literal, and spreads.
	console.log(box.next().pair(box.n, box.next().n), box.n);
	const made = { x: i, y: i++, z: i };
	console.log(made.x, made.y, made.z);
	console.log([...xs, xs.push(4), ...xs].join());
	console.log(Math.max(...xs, xs.push(50), xs.length));
	const seen = new Set<number>([1, 2]);
	console.log([...seen, seen.add(3).size, ...seen].join());
	const ages = new Map<string, number>([['ann', 3]]);
	console.log(ages.get('ann'), ages.set('ann', 4).size, ages.get('ann'));
	// Properties with code of their own.
	console.log(box.level, (box.level = 8), box.level, box.note('!'), box.log);
	const before = box.log + box.note('?') + box.log;
	console.log(before);
	// Only what runs is run.
	let k = 0;
	console.log(k > 0 && k++ > 0, k, k === 0 || k++ > 0, k, k === 0 ? k : k++, k);
	console.log(k, k === 0 ? k++ : -1, k, k++ > 0 && k++ > 0, k);
	let t = 'a';
	console.log(t + (t += 'b') + t, t.length + (t = 'xyz').length + t.length);
}
