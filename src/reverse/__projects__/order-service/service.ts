import { bus } from './events';
import { OutOfStock, DomainError } from './errors';
import * as fmt from './format';
import Counter from './format';
import { now, type Repository } from './repo';
import { Level, type Order, type OrderLine, type OrderStatus, type Product } from './types';
const NEXT: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
	new: ['paid', 'cancelled'],
	paid: ['shipped', 'cancelled'],
	shipped: [],
	cancelled: [],
};
export class OrderService {
	private readonly ids = new Counter();
	constructor(
		private readonly products: Repository<Product>,
		private readonly orders: Repository<Order>,
		private readonly lowAt = 2,
	) {}
	place(...lines: OrderLine[]): Order {
		const short = lines
			.map(({ productId, quantity }) => quantity - this.products.get(productId).stock)
			.filter((n) => n > 0);
		if (short.length) throw new OutOfStock(Math.max(...short));
		for (const { productId, quantity } of lines) {
			const p = this.products.get(productId);
			p.stock -= quantity;
			if (p.stock <= this.lowAt) bus.emit('stock.low', { name: p.name, left: p.stock });
		}
		const order: Order = {
			id: `o${this.ids.next()}`,
			createdAt: now(),
			lines,
			status: 'new',
			history: [],
		};
		fmt.log(Level.Info, `placed ${order.id}`);
		return this.orders.save(order);
	}
	total(order: Order): number {
		return order.lines.reduce(
			(sum, l) => sum + this.products.get(l.productId).price * l.quantity,
			0,
		);
	}
	move(id: string, to: OrderStatus): Order {
		const order = this.orders.get(id);
		if (!NEXT[order.status].includes(to))
			throw new DomainError(`${order.status} -> ${to}`, 'STATUS');
		order.history.push({ at: now(), status: order.status });
		order.status = to;
		if (to === 'paid') bus.emit('order.paid', { id, total: this.total(order) });
		if (to === 'cancelled')
			order.lines.forEach((l) => {
				this.products.get(l.productId).stock += l.quantity;
			});
		fmt.log(Level.Debug, `moved ${id}`);
		return order;
	}
}
