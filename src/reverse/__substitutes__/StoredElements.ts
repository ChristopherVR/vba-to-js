// An element of an array that is a member of another object.
class Box { public items: number[] = [1, 2, 3]; public grid: number[][] = [[1], [2]]; public n = 1; public m: Map<string, number> = new Map(); }
class Outer { public box = new Box(); }
export function main(): void {
	const b = new Box();
	b.items[0] = 9;
	b.items[1]!++;
	b.items[2]! += 5;
	b.grid[1]![0] = 7;
	b.m.set('a', 1);
	const o = new Outer();
	o.box.items[1] = 4;
	[b.items[0], b.items[1]] = [b.items[1]!, b.items[0]!];
	console.log(b.items.join(), b.grid[1]![0], b.m.size, o.box.items.join());
	b.items.sort((x, y) => x - y);
}
