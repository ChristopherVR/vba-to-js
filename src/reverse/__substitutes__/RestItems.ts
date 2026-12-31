// Rest parameters, rest patterns and spreads hold the very arrays they are made from.
interface Order {
	id: number;
	lines: string[];
	notes: string[];
}
function addToFirst(n: number, ...lists: number[][]): number {
	lists[0]!.push(n);
	return lists.length;
}
function both(a: number[], b: number[]): void {
	b.push(1);
	a.push(3);
}
function counted(...xs: number[]): number {
	const held = { xs };
	held.xs.push(1);
	return xs.length;
}
export function main(): void {
	const rows = [[1], [2], [3]];
	const [first, ...others] = rows;
	others[0]!.push(9);
	first!.push(7);
	console.log(rows, others);

	const order: Order = { id: 1, lines: ['a'], notes: ['n'] };
	const { id, ...rest } = order;
	rest.lines.push('b');
	console.log(id, order, rest);
	const copy = { ...order };
	copy.notes.push('m');
	console.log(order.notes, copy.notes);

	const pair: [number[], number[]] = [[1], [2]];
	console.log(addToFirst(4, pair[0], pair[1]), addToFirst(5, ...pair), pair);
	both(...pair);
	console.log(pair, counted(1), counted(1, 2));

	const by: Record<string, number[]> = { p: [0] };
	if (rows.length > 5) by['q'] = first!;
	first!.push(8);
	console.log(by, rows[0]);
}
