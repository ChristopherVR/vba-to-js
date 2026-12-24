// JSON with functions and toJSON, exact numbers, and stores into parsed values.
class Money { constructor(public amount: number, public unit: string) {} toJSON(): unknown { return `${this.amount} ${this.unit}`; } }
class Point { x = 1; y = 2.5; constructor(public name: string) {} }
interface Doc { list: number[]; deep: { a: number[][] }; name: string; tags?: string[] }
export function main(): void {
	functions();
	const v = { a: 1, b: 'x', c: [1, 2, { d: 3 }], e: null, f: true };
	console.log(JSON.stringify(v, (_k, x) => (typeof x === 'number' ? x * 2 : x)));
	console.log(JSON.stringify(v, (k, x) => (k === 'b' ? undefined : x)));
	console.log(JSON.stringify(v, ['a', 'c']));
	console.log(JSON.stringify(v, ['a', 'c', 'd'], 2));
	console.log(JSON.stringify(v, null, '--'));
	console.log(JSON.stringify([0.1, 1 / 3, 0.1 + 0.2, 1e21, 1e-7, 123456789012345680000, -0, 5e-324, 1.7976931348623157e308, 100, 2 ** 53, 0.000001]));
	console.log(JSON.parse('0.30000000000000004') === 0.1 + 0.2, JSON.parse('1e3'), JSON.parse('-12.5E-1'));
	console.log(JSON.stringify(new Money(5, 'EUR')), JSON.stringify({ m: new Money(1, 'x'), p: new Point('q') }), JSON.stringify([new Point('z')]));
	const p = JSON.parse('{"list":[1,2,3],"deep":{"a":[[1],[2,3]]},"name":"n"}') as Doc;
	p.list[0] = 10; p.list[1]! += 5; p.list[2]!++;
	p.deep.a[1]![0] = 7;
	p.list.push(99);
	p.name = 'changed';
	console.log(JSON.stringify(p));
	const q: any = JSON.parse('[1,{"k":[5,6]},[7]]');
	q[0] = 2; q[1].k[1] = 'six'; q[2][0] = null;
	console.log(JSON.stringify(q));
	const r = JSON.parse('{"a":1,"b":[1,2],"c":{"d":3}}', (_k, x) => (typeof x === 'number' ? x + 1 : x));
	console.log(JSON.stringify(r));
	const s = JSON.parse('{"a":1,"b":2}', (k, x) => (k === 'a' ? undefined : x));
	console.log(JSON.stringify(s));
	const o = { tags: [1, 2, 3], n: 1 };
	o.tags[0] = 9;
	console.log(JSON.stringify(o), o.tags[0]);
}

interface Item { id: number; name: string; tags: string[] }
class Temp { constructor(public c: number) {} toJSON() { return { celsius: this.c }; } }
class Bag { items: Item[] = []; add(i: Item): void { this.items.push(i); } }
const redact = (k: string, v: unknown): unknown => (k === 'secret' ? '***' : v);
function dates(k: string, v: any): any { return k === 'when' ? 'at ' + v : v; }
export function functions(): void {
	parts();
	console.log(JSON.stringify({ secret: 1, a: { secret: 2, b: 3 } }, redact));
	console.log(JSON.stringify({ when: 'x', l: [1] }, dates, 1));
	const b = new Bag();
	b.add({ id: 1, name: 'n', tags: ['x', 'y'] });
	console.log(JSON.stringify(b), JSON.stringify([new Temp(3), null, undefined, true]));
	const back = JSON.parse(JSON.stringify(b)) as { items: Item[] };
	back.items[0]!.tags[1] = 'z';
	back.items[0]!.tags.push('w');
	back.items[0]!.id += 41;
	back.items.push({ id: 2, name: 'm', tags: [] });
	back.items[1]!.tags.push('q');
	delete (back as any).none;
	console.log(JSON.stringify(back), back.items.length);
	let t = 0;
	JSON.parse('[1,2,[3,4]]', (_k, v) => { if (typeof v === 'number') t += v; return v; });
	console.log(t);
	const m = JSON.parse('{"a":[{"v":1},{"v":2}]}');
	for (const x of m.a) x.v *= 10;
	m.a[0].v++;
	m.a.reverse();
	console.log(JSON.stringify(m), JSON.stringify('q"\\\n\u0001é'), JSON.stringify(undefined) === undefined);
	console.log(JSON.stringify({ u: undefined, f: null, nested: [[], {}] }));
	console.log(JSON.stringify([1, [2]], null, 2));
	try { console.log(JSON.stringify({ x: 10n as any })); } catch { console.log('bigint'); }
	try { JSON.parse('{bad'); } catch { console.log('syntax'); }
	const k = JSON.parse('{"0":"zero","list":[0,0]}');
	const i = 1;
	k.list[i] = k.list[i] + 5; k['list'][0]--;
	console.log(JSON.stringify(k), k[0]);
	const [first, { z }] = JSON.parse('[7,{"z":[8,9]}]');
	console.log(first, z[1]);
}
export function parts(): void {
	const d = JSON.parse('{"2020":"y","rows":[{"id":1,"v":[1,2]},{"id":2,"v":[3]}]}');
	console.log(d.rows.map((r: any) => r.id * 2).join(), d.rows.filter((r: any) => r.v.length > 1).length, d.rows[5] === undefined, d[2020], d.rows[0].v[1]);
	d.rows.forEach((r: any, i: number) => { r.v[0] = i; });
	console.log(JSON.stringify(d.rows), d.rows.find((r: any) => r.id === 2).v[0]);
	const key = 'rows';
	for (let i = 0; i < d[key].length; i++) d[key][i].id = d[key][i].id + '!';
	console.log(JSON.stringify(d[key]));
	for (const k in d) console.log(k);
	for (const [k, v] of Object.entries(d)) console.log(k, typeof v);
	const typed: Record<string, number[]> = JSON.parse('{"a":[1]}');
	typed.a![0] = 5; typed['b'] = [1]; typed.b.push(3);
	console.log(JSON.stringify(typed));
	const arr: number[] = JSON.parse('[1,2]');
	arr[0] = 9; arr.push(4);
	console.log(arr.length, JSON.stringify(arr));
}
