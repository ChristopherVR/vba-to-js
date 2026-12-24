// Functions that change an array they are given from a field, a record, a Map or a closure.
function grow(xs: number[], n: number): number { xs.push(n); return xs.length; }
function twice(xs: number[], n: number): number { return grow(xs, n) + grow(xs, n); }
class Box { items: number[] = [1]; rec: { list: number[] } = { list: [] }; private own: number[] = [];
	add(n: number): number { return grow(this.items, n) + grow(this.own, n) + this.own.length; }
	fill(xs: number[], n: number): this { xs.push(n); return this; } }
export function main(): void {
	const bx = new Box(); const rec = { list: [1], in: { list: [2], rows: [[1], [2]] } };
	grow(bx.items, 5); console.log(bx.items.join());
	grow(rec.list, 2); grow(rec.in.list, 3); console.log(rec.list.join(), rec.in.list.join());
	console.log(grow(bx.rec.list, 7), bx.rec.list.length, twice(rec.in.list, 9), rec.in.list.join());
	console.log(bx.add(3), bx.items.join());
	bx.fill(rec.list, 8).fill(rec.list, 9); console.log(rec.list.join());
	grow(rec.in.rows[1]!, 6); console.log(rec.in.rows[1]!.join());
	const m = new Map<string, number[]>([['a', [1]]]); grow(m.get('a')!, 4); console.log(m.get('a')!.join());
	let i = 0; const boxes = [new Box(), new Box()]; grow(boxes[i++]!.items, i); grow(boxes[i++]!.items, i); console.log(i, boxes.map((b) => b.items.join('+')).join());
	console.log(grow(rec.list, grow(rec.list, 1)), rec.list.join());
	console.log(Math.max(grow(bx.items, 1), grow(bx.items, 2)), bx.items.join());
	const caught: number[] = []; const f = () => grow(caught, 1); f(); f(); console.log(caught.length);
	const h = () => grow(bx.items, 8); console.log(h(), bx.items.length);
	for (const b of boxes) grow(b.items, 0); console.log(boxes.map((b) => b.items.join('+')).join());
	const al = bx.items; grow(bx.items, 77); console.log(al.length === bx.items.length);
	if (grow(rec.list, 3) > 2) console.log('big', rec.list.length);
	const pl = [1]; console.log(fresh(pl), pl.join(), fresh(bx.items), bx.items.length);
	while (grow(rec.list, 0) < 12); console.log(rec.list.length);
}
function fresh(xs: number[]): number { xs.push(1); xs = [9, 9]; xs.push(2); return xs.length; }
