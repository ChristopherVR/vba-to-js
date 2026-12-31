// Items that may not be there, changed at the end of a chain.
class Box {
	rows: number[][] = [[1], [2, 3]];
	add(n: number): void {
		this.rows.at(-1)?.push(n);
		this.rows[0]?.unshift(n);
	}
}
function grow(xs: number[], n: number): void {
	xs.push(n);
}
export function main(): void {
	const out: number[][] = [
		[1, 2],
		[3, 4],
	];
	const m = new Map<string, number[][]>([['a', [[1]]]]);
	const o: Record<string, number[]> = { a: [1] };
	out[2]?.push(8);
	m.get('a')?.at(-1)?.push(1);
	o['a']?.push(1);
	o['b']?.push(1);
	out[1]?.reverse();
	const n = out[0]?.push(3);
	console.log(out, n, m.get('a'), o);
	if (out[1]) out[1].push(5);
	out.at(-1)?.push(8);
	out.at(0)!.pop();
	out.at(-2)!.push(9);
	out.at(5)?.push(1);
	const k = out.at(-1)?.pop();
	console.log(out, k);
	grow(out[1]!, 7);
	grow(out.at(-1)!, 6);
	console.log(out.at(-1), out.at(-1)?.length, out.at(9)?.length);
	const b = new Box();
	b.add(4);
	b.rows[1]?.splice(0, 1);
	b.rows[7]?.push(1);
	console.log(b.rows, b.rows[1]?.[0], b.rows[9]?.[0]);
	const grid = [[[1], [2]], [[3]]];
	grid[0]?.[1]?.push(5);
	grid[1]![0]![0]!++;
	console.log(grid);
	const obj = { list: [[1]] as number[][] | undefined };
	obj.list?.[0]?.push(2);
	obj.list?.push([3]);
	console.log(obj.list);
	const i = 1;
	out[i - 1]?.push(1);
	for (const q of [0, 1, 2]) out[q]?.push(q);
	console.log(out);
}
