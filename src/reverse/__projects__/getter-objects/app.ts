// Interfaces and object types that some literal gives a getter: all their objects are of a class.
import { carts } from './carts';
import { orders } from './orders';
import { people } from './people';
import { typed } from './typed';

export function main(): void {
	typed();
	people();
	carts();
	orders();
}
