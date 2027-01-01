export type Id = string;
export interface Entity {
	readonly id: Id;
	createdAt: number;
}
export interface Product extends Entity {
	name: string;
	price: number;
	tags: string[];
	stock: number;
}
export interface OrderLine {
	productId: Id;
	quantity: number;
}
export type OrderStatus = 'new' | 'paid' | 'shipped' | 'cancelled';
export interface Order extends Entity {
	lines: OrderLine[];
	status: OrderStatus;
	history: { at: number; status: OrderStatus }[];
}
export type Listener<E> = (event: E) => void;
export enum Level {
	Debug = 1,
	Info,
	Warn = 10,
}
