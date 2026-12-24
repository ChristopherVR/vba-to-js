class Box { items: number[] = [1]; }
function grow(xs: number[], n: number): number { xs.push(n); return xs.length; }
function run(f: (xs: number[], n: number) => number, xs: number[]): number { return f(xs, 9); }
function sum(a: number, b: number): number { return a * 10 + b; }
export function main(): void {
	const box = new Box(); const rec = { list: [1, 2], in: { deep: [3] } };
	const add = (xs: number[], n: number): number => { xs.push(n); return xs.length; };
	add(box.items, 5); add(rec.in.deep, 6);
	console.log(run(grow, rec.list), run(add, box.items), box.items.join(), rec.list.join(), rec.in.deep.join());
	console.log(sum(grow(box.items, 1), add(rec.in.deep, 2)), box.items.join(), rec.in.deep.join());
	const inner = (): void => { grow(rec.list, 7); add(box.items, 8); };
	inner(); console.log(rec.list.join(), box.items.join());
	const plain = [1]; add(plain, 2); run(add, plain); console.log(plain.join());
}
