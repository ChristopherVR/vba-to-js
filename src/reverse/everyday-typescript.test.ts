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
