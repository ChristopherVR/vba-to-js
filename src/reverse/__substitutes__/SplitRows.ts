// Rows of a text whose cells may be missing: what trim, split and a generator give is a list of texts.
class Span {
	constructor(
		private readonly from: number,
		private readonly to: number,
	) {}
	*[Symbol.iterator](): Iterator<number> {
		for (let i = this.from; i < this.to; i++) yield i;
	}
}

function* cells(line: string): Generator<string> {
	let cell = '';
	for (const c of line) {
		if (c === ',') {
			yield cell;
			cell = '';
		} else cell += c;
	}
	yield cell;
}

function table(text: string): Record<string, string>[] {
	const [head, ...rows] = text
		.trim()
		.split(/\r?\n/)
		.map((line) => [...cells(line)]);
	return rows.map((row) => Object.fromEntries(head!.map((name, i) => [name, row[i] ?? '-'])));
}

class Point {
	readonly x: number;
	constructor(x = 7) {
		this.x = x;
	}
}

export function main(): void {
	console.log(table('a,b\n1,2\n3\n'));
	rows: for (const x of new Span(0, 4)) {
		for (const y of new Span(0, 3)) {
			if (y > x) continue rows;
			if (x * y === 4) break rows;
			console.log(x, y);
		}
	}
	const none = [1, 2].find((n) => n > 5);
	console.log(new Point(none).x, new Point(1).x);
}
