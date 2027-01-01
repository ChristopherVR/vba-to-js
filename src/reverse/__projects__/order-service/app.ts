import { bus } from './events';
import { isDomain, NotFound } from './errors';
import { lines, money, table } from './format';
import { MemoryRepo, now, resetClock } from './repo';
import { OrderService } from './service';
import type { Order, Product } from './types';
const product = (
	id: string,
	name: string,
	price: number,
	stock: number,
	...tags: string[]
): Product => ({ id, name, price, stock, tags, createdAt: now() });
function attempt(name: string, f: () => unknown): void {
	try {
		f();
		console.log(name, 'ok');
	} catch (e) {
		if (isDomain(e, 'NOT_FOUND')) console.log(name, 'missing', e.message, e instanceof NotFound);
		else if (isDomain(e)) console.log(name, e.name, e.code, e.message);
		else throw e;
	}
}
export function main(): void {
	resetClock();
	const products = new MemoryRepo<Product>('product', [
		product('p1', 'Pen', 120, 10, 'office'),
		product('p2', 'Mug', 899, 3, 'kitchen', 'gift'),
	]);
	const orders = new MemoryRepo<Order>('order');
	const service = new OrderService(products, orders);
	const seen: string[] = [];
	const off = bus.on('order.paid', ({ id, total }) => seen.push(`${id}:${money(total)}`));
	bus.on('stock.low', (e) => seen.push(`low ${e.name} ${e.left}`));
	const o = service.place({ productId: 'p1', quantity: 2 }, { productId: 'p2', quantity: 1 });
	attempt('pay', () => service.move(o.id, 'paid'));
	attempt('again', () => service.move(o.id, 'paid'));
	attempt('none', () => service.move('o9', 'paid'));
	attempt('short', () =>
		service.place({ productId: 'p2', quantity: 5 }, { productId: 'p1', quantity: 9 }),
	);
	off();
	const o2 = service.place({ productId: 'p2', quantity: 2 });
	service.move(o2.id, 'paid');
	service.move(o2.id, 'cancelled');
	console.log(seen, lines);
	table([
		['name', 'price', 'stock', 'tags'],
		...products.all().map((p) => [p.name, p.price, p.stock, p.tags.join('/')]),
	]).forEach((l) => console.log(l));
	console.log(
		orders.all((x) => x.status === 'paid').map((x) => x.id),
		orders.size,
		o.history,
		o2.history.map((h) => h.status),
		money(5, 'USD'),
		products.remove('p1'),
		products.size,
		now(),
	);
}
