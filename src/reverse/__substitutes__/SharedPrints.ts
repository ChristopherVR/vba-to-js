// A shared list that is printed, joined, serialised, copied and compared in every way.
class Panel {
	constructor(
		public rows: number[],
		public title: string,
	) {}
	add(n: number): void {
		this.rows.push(n);
	}
}
const makeAdder =
	(list: number[]) =>
	(n: number): number =>
		list.push(n);
export function main(): void {
	const data: number[] = [3, 1, 2];
	const a = new Panel(data, 'A');
	const b = new Panel(data, 'B');
	const add = makeAdder(data);
	a.add(9);
	add(7);
	console.log(data, a.rows, b.rows.length);
	console.log(`${data}`, String(b.rows), data + '!', data.join('-'));
	console.log(JSON.stringify(data), JSON.stringify({ rows: b.rows }), JSON.stringify(a));
	console.log(a);
	console.log({ list: data, n: 1 });
	console.log(Array.isArray(data), typeof data, a.rows === b.rows, data === a.rows);
	const copy = [...data];
	copy.push(100);
	const sliced = data.slice(1, 3);
	console.log(
		copy.length,
		sliced,
		data.concat([5, 6]),
		[0].concat(data),
		[...data, ...copy].length,
	);
	data.sort((x, y) => x - y);
	console.log(b.rows[0], b.rows.at(-1), b.rows.indexOf(9), b.rows.includes(4));
	for (const [i, v] of a.rows.entries()) if (i < 2) console.log(i, v);
	for (const v of b.rows) if (v > 7) console.log(v);
	console.log(
		Math.max(...data),
		new Set(data).size,
		Array.from(data, (x) => x * 2),
		data.map((x) => x + 1),
	);
	const [first, ...others] = data;
	console.log(first, others, (data.length = 2), b.rows);
	console.log(
		data.reduce((s, x) => s + (x ?? 0), 0),
		data.some((x) => x > 1),
		data.filter(Boolean),
	);
}
