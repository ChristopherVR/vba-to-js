// Members of values of which nothing is known: a Dictionary or an object of a class at run time.
class Pt { x = 1; kids: number[] = [1]; get dbl() { return this.x * 2; } add(n: number) { this.x += n; return this.x; } }
function anyOf(k: number): any { return k ? { a: { b: 2 }, x: 5, f: (n: number) => n + 1, add: (n: number) => 'fn' + n, list: [1, 2] } : new Pt(); }
export function main(): void {
	const u = anyOf(1); const c = anyOf(0);
	console.log(u.a.b, u.x, c.x, c.dbl, u.f(3), u.add(1), c.add(2), u.nope === undefined);
	u.a.b = 1; u.x = 6; c.x = 9; u.a.b++; u.a.b += 5; c.x += 1;
	console.log(u.a.b, u.x, c.x, 'a' in u, 'zz' in u);
	delete u.a;
	console.log('a' in u, u.a === undefined, u.list.length, u.list[1]);
	u.list[1] = 7; u.list.push(8); c.kids.push(4); c.kids[0] = 3;
	console.log(u.list.join(), c.kids.join());
	const k = 'x';
	console.log(u[k], c[k]);
	u[k] = 1; c[k] = 2; u['y' + 1] = 3;
	console.log(u[k], c[k], u.y1);
	u.obj = { d: 1 }; u.obj.d = 2; u.pt = c;
	console.log(u.obj.d, u.pt.x, u.pt.add(1));
	const list: any[] = [{ n: { m: 1 } }, new Pt()];
	console.log(list[0].n.m, list[1].x, list.map((q) => q.x ?? 'none').join());
	u.add(3); c.add(4);
	const { x, obj } = u; console.log(x, obj.d, c.x);
	console.log(u.a?.b ?? 'gone', c.x);
}
