// Shapes that hand-written TypeScript is full of: functions held by constants, options with defaults,
// and values that may be missing. Each project prints here what it prints as VBA.
import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

async function vba(files: Record<string, string>, entry: string) {
	const { modules, diagnostics } = reverseModules(
		Object.entries(files).map(([fileName, source]) => ({ fileName, source })),
	);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	return { modules, printed: await runVba(modules, entry) };
}

it('writes a constant that holds a function as a procedure', async () => {
	const { modules, printed } = await vba({
		'm.ts': `const twice = (n: number): number => n * 2;
export const add = (a: number, b?: number): number => a + (b ?? 1);
export const log = function (s: string): void {
	console.log(s);
};
export function main(): void {
	log(String(add(twice(2)) + add(1, 2)));
	console.log([1, 2].map(twice).join());
}
`,
	}, 'm.main');
	expect(printed).toEqual({ lines: ['8', '2,4'], error: null });
	const code = modules.find((m) => m.name === 'm')?.code;
	expect(code).toContain('Public Function add(ByVal a As Double, Optional ByVal b As Variant) As Double');
	expect(code).toContain('Public Sub log(ByVal s As String)');
	expect(modules.map((m) => m.name)).toEqual(expect.not.arrayContaining(['mFn']));
});

it('takes a parameter with a default apart, given or not', async () => {
	const { printed } = await vba({
		'm.ts': `interface Opts { size?: number; tag?: string; deep?: { on: boolean } }
export function draw(name: string, { size = 1, tag = 'x', deep: { on } = { on: false } }: Opts = {}): string {
	return \`\${name} \${size} \${tag} \${on}\`;
}
const pick = ([a, b]: number[] = [7, 8]): number => a * b;
class Pen {
	width: number;
	constructor(readonly name: string, { width = 2 }: { width?: number } = {}) {
		this.width = width;
	}
	line({ to, from = 0 }: { to: number; from?: number } = { to: 9 }): number {
		return (to - from) * this.width;
	}
}
class Thick extends Pen {
	constructor(name: string, { extra = 1 }: { extra?: number } = {}) {
		super(name, { width: 10 });
		this.width += extra;
	}
}
export function main(): void {
	console.log(draw('a'), draw('b', { size: 3 }), draw('c', { deep: { on: true }, tag: 'y' }));
	console.log(pick(), pick([2, 3]));
	const p = new Pen('p'), q = new Pen('q', { width: 5 }), t = new Thick('t'), u = new Thick('u', { extra: 4 });
	console.log(p.line(), q.line({ to: 4, from: 1 }), t.line(), u.line({ to: 2 }), t.name);
}
`,
	}, 'm.main');
	expect(printed).toEqual({
		lines: ['a 1 x false b 3 x false c 1 y true', '56 6', '18 15 99 28 t'],
		error: null,
	});
});

it('tells a missing value from zero, no text and false', async () => {
	const { printed } = await vba({
		'n.ts': `interface P { n?: number; s?: string; b?: boolean; inner?: { k?: number } }
function get(p: P, key: string): number | undefined { return key === 'n' ? p.n : undefined; }
export function main(): void {
	const list: P[] = [{ n: 0 }, { s: '' }, { b: false, inner: {} }, { inner: { k: 0 } }];
	for (const p of list) console.log(p.n ?? 5, p.s ?? 'd', p.b ?? true, p.inner?.k ?? 7, get(p, 'n') ?? -1);
	const [first = 3, second = 4] = [undefined, 0] as (number | undefined)[];
	console.log(first, second);
	const m = new Map<string, number>([['a', 0]]);
	console.log(m.get('a') ?? 1, m.get('b') ?? 1);
	for (const { n = 9, inner: { k = 8 } = {} } of list) console.log(n, k);
}
`,
	}, 'n.main');
	expect(printed.error).toBeNull();
	expect(printed.lines).toEqual([
		'0 d true 7 0',
		'5  true 7 -1',
		'5 d false 7 -1',
		'5 d true 0 -1',
		'3 0',
		'0 1',
		'0 8',
		'9 8',
		'9 8',
		'9 0',
	]);
});

it('runs a project of two files, with errors as classes', async () => {
	const { printed } = await vba({
		'order-service.ts': `export interface OrderLine { sku: string; qty: number; price: number }
export type Status = 'open' | 'paid' | 'shipped';
export interface Order { id: number; lines: OrderLine[]; status: Status; note?: string }

const orders: Order[] = [];
let nextId = 1;

export const createOrder = (lines: OrderLine[], note?: string): Order => {
	const order: Order = { id: nextId++, lines, status: 'open', note };
	orders.push(order);
	return order;
};

export function total(order: Order, { discount = 0, round = true }: { discount?: number; round?: boolean } = {}): number {
	const sum = order.lines.reduce((acc, { qty, price }) => acc + qty * price, 0) * (1 - discount);
	return round ? Math.round(sum * 100) / 100 : sum;
}

export function find(id: number): Order | undefined {
	return orders.find((o) => o.id === id);
}

export function byStatus(): Record<string, number> {
	const out: Record<string, number> = {};
	for (const { status } of orders) out[status] = (out[status] ?? 0) + 1;
	return out;
}

export class OrderError extends Error {
	constructor(public readonly orderId: number, message: string) {
		super(message);
		this.name = 'OrderError';
	}
}

export function pay(id: number): void {
	const order = find(id);
	if (!order) throw new OrderError(id, \`No order \${id}\`);
	switch (order.status) {
		case 'open':
			order.status = 'paid';
			break;
		default:
			throw new OrderError(id, \`Order \${id} is \${order.status}\`);
	}
}
`,
		'index.ts': `import { createOrder, total, pay, byStatus, find, OrderError, type Order } from './order-service';
import type { OrderLine } from './order-service';

const LINES: ReadonlyArray<OrderLine> = [
	{ sku: 'A', qty: 2, price: 9.99 },
	{ sku: 'B', qty: 1, price: 5 },
];

function describe(o?: Order): string {
	return \`\${o?.id ?? '-'}: \${o?.lines.map((l) => l.sku).join('/') ?? 'none'} \${o?.note?.toUpperCase() ?? ''}\`.trim();
}

export default function main() {
	const a = createOrder([...LINES], 'fast');
	createOrder(LINES.filter((l) => l.qty > 1));
	console.log(describe(a), total(a), total(a, { discount: 0.1 }), total(a, { round: false, discount: 0.5 }).toFixed(3));
	pay(a.id);
	try {
		pay(a.id);
	} catch (e) {
		if (e instanceof OrderError) console.log(e.name, e.orderId, e.message);
	} finally {
		console.log('done');
	}
	try { pay(99); } catch (e) { console.log((e as Error).message); }
	for (const [k, v] of Object.entries(byStatus()).sort(([x], [y]) => x.localeCompare(y))) console.log(k, v);
	console.log(describe(find(2)), describe(find(7)), [3, 1, 2].sort((p, q) => q - p).join());
}
`,
	}, 'index.main');
	expect(printed.error).toBeNull();
	expect(printed.lines).toEqual([
		'1: A/B FAST 24.98 22.48 12.490',
		'OrderError 1 Order 1 is paid',
		'done',
		'No order 99',
		'open 1',
		'paid 1',
		'2: A -: none 3,2,1',
	]);
});

it('gives a function used as a value the same value each time', async () => {
	const { printed } = await vba({ 'm.ts': `const onA = (): void => console.log('a');
function onB(): void { console.log('b'); }
const table: { [k: string]: (n: number) => number } = { inc: (n) => n + 1 };
const later = (n: number): number => n + 1;
class Bus {
	private list: (() => void)[] = [];
	on(f: () => void): void { this.list.push(f); }
	off(f: () => void): void { this.list = this.list.filter((g) => g !== f); }
	fire(): void { for (const f of this.list) f(); }
}
export function main(): void {
	const b = new Bus();
	b.on(onA); b.on(onB); b.fire();
	b.off(onA); b.fire();
	b.off(onB); b.fire();
	const s = new Set<unknown>([onA]);
	const p = later, q = later;
	console.log(s.has(onA), p === q, p === later, table['inc']!(4));
}
` }, 'm.main');
	expect(printed).toEqual({ lines: ['a', 'b', 'b', 'true true true 5'], error: null });
});

it('reads text, groups it in a Map and sorts it', async () => {
	const { printed } = await vba({
		'text-utils.ts': `/** Splits a line of CSV. */
export function parseLine(line: string, sep = ','): string[] {
	const out: string[] = [];
	let cur = '', quoted = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i]!;
		if (quoted) {
			if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
			else if (ch === '"') quoted = false;
			else cur += ch;
		} else if (ch === '"') quoted = true;
		else if (ch === sep) { out.push(cur); cur = ''; }
		else cur += ch;
	}
	return [...out, cur];
}
export const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const pad = (n: number, w = 3) => String(n).padStart(w, '0');
export const words = (s: string): Record<string, number> =>
	s.split(/\\s+/).filter(Boolean).reduce<Record<string, number>>((acc, w) => ({ ...acc, [w]: (acc[w] ?? 0) + 1 }), {});
`,
		'report.ts': `import * as text from './text-utils';
import { slug, pad } from './text-utils';
interface Row { name: string; qty: number; tags: string[] }
const CSV = \`name,qty,tags
"Smith, J",2,a|b
Lee,10,
"O""Neil",3,b\`;
function rows(): Row[] {
	const [, ...lines] = CSV.split('\\n');
	return lines.map((l) => {
		const [name, qty, tags] = text.parseLine(l);
		return { name: name!, qty: Number(qty), tags: tags ? tags.split('|') : [] };
	});
}
export function run(): void {
	const all = rows();
	const byTag = new Map<string, Row[]>();
	for (const r of all) for (const t of r.tags) {
		const list = byTag.get(t) ?? [];
		list.push(r);
		byTag.set(t, list);
	}
	all.sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
	all.forEach((r, i) => console.log(\`\${pad(i + 1)} \${r.name.padEnd(10, '.')} \${r.qty.toFixed(1)}\`));
	byTag.forEach((list, tag) => console.log(tag, list.map((r) => slug(r.name)).join(';')));
	const { qty: most = 0, ...rest } = all[0]!;
	console.log(most, Object.keys(rest).join());
	console.log(JSON.stringify(text.words('a b a  c')), Math.max(...all.map((r) => r.qty)));
	const total = all.reduce((s, r) => s + r.qty, 0);
	console.log(\`avg \${(total / all.length).toFixed(2)}\`, all.some((r) => r.qty > 9) && !all.every((r) => r.tags.length));
	outer: for (const r of all) {
		for (const c of r.name) if (c === 'n') { console.log('n in', r.name); continue outer; }
	}
}
`,
	}, 'report.run');
	expect(printed.error).toBeNull();
	expect(printed.lines).toEqual([
		'001 Lee....... 10.0',
		'002 O"Neil.... 3.0',
		'003 Smith, J.. 2.0',
		'a smith-j',
		'b smith-j;o-neil',
		'10 name,tags',
		'{"a":2,"b":1,"c":1} 10',
		'avg 5.00 true',
	]);
});

it('tells a file from a class of the same name', async () => {
	const { printed } = await vba({
		'stack.ts': `export abstract class Shape {
	static count = 0;
	protected constructor(public readonly kind: string) { Shape.count++; }
	abstract area(): number;
	toString(): string { return \`\${this.kind}(\${this.area().toFixed(2)})\`; }
	get big(): boolean { return this.area() > 10; }
}
export class Sq extends Shape {
	#side: number;
	constructor(side: number) { super('sq'); this.#side = side; }
	area(): number { return this.#side ** 2; }
	set side(v: number) { if (v < 0) throw new RangeError('negative'); this.#side = v; }
	get side(): number { return this.#side; }
}
export class Rnd extends Shape {
	constructor(private r: number) { super('rnd'); }
	override area(): number { return Math.PI * this.r * this.r; }
	override toString(): string { return '~' + super.toString(); }
}
export class Stack<T> {
	private items: T[] = [];
	push(...xs: T[]): this { this.items.push(...xs); return this; }
	pop(): T | undefined { return this.items.pop(); }
	peek(): T | undefined { return this.items[this.items.length - 1]; }
	get size(): number { return this.items.length; }
	*[Symbol.iterator](): Generator<T> { for (let i = this.items.length - 1; i >= 0; i--) yield this.items[i]!; }
}
`,
		'program.ts': `import { Shape, Sq, Rnd, Stack } from './stack';
type Op = '+' | '-' | '*';
const OPS: Record<Op, (a: number, b: number) => number> = {
	'+': (a, b) => a + b,
	'-': (a, b) => a - b,
	'*': (a, b) => a * b,
};
function rpn(src: string): number {
	const st = new Stack<number>();
	for (const tok of src.split(' ')) {
		if (tok in OPS) { const b = st.pop()!, a = st.pop()!; st.push(OPS[tok as Op](a, b)); }
		else st.push(parseFloat(tok));
	}
	return st.pop() ?? NaN;
}
export function run(): void {
	const shapes: Shape[] = [new Sq(2), new Rnd(3), new Sq(5)];
	console.log(shapes.map(String).join(' '), Shape.count);
	console.log(shapes.filter((s) => s.big).length, shapes[0] instanceof Sq, shapes[1] instanceof Sq);
	const s = shapes[0] as Sq;
	s.side = 6;
	console.log(s.side, s.area(), \`\${s}\`);
	try { s.side = -1; } catch (e) { console.log(e instanceof RangeError, (e as Error).message); }
	console.log(rpn('3 4 + 2 *'), rpn('10 2 8 * -'));
	const st = new Stack<string>().push('a', 'b').push('c');
	for (const x of st) console.log(x);
	console.log([...st].join(''), st.size, st.peek());
	let n = 0;
	do { n += 3; if (n % 2 === 0) continue; } while (n < 10);
	console.log(n, n > 10 ? 'big' : 'small', typeof n, void 0 === undefined);
	const d = new Date(2024, 1, 29);
	console.log(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getDay());
}
`,
	}, 'program.run');
	expect(printed.error).toBeNull();
	expect(printed.lines).toEqual([
		'sq(4.00) ~rnd(28.27) sq(25.00) 3',
		'2 true false',
		'6 36 sq(36.00)',
		'true negative',
		'14 -6',
		'c',
		'b',
		'a',
		'cba 3 c',
		'12 big number true',
		'2024 2 29 4',
	]);
});
