import type { Entity, Id } from './types';
import { NotFound } from './errors';
let clock = 100;
export const now = () => clock++;
export const resetClock = (to = 100) => {
	clock = to;
};
export interface Repository<T extends Entity> {
	get(id: Id): T;
	all(where?: (x: T) => boolean): T[];
	save(x: T): T;
	remove(id: Id): boolean;
}
export class MemoryRepo<T extends Entity> implements Repository<T> {
	protected readonly items = new Map<Id, T>();
	constructor(
		private readonly kind: string,
		seed: readonly T[] = [],
	) {
		seed.forEach((x) => this.save(x));
	}
	get(id: Id): T {
		const x = this.items.get(id);
		if (!x) throw new NotFound(this.kind, id);
		return x;
	}
	all(where: (x: T) => boolean = () => true): T[] {
		return [...this.items.values()].filter(where);
	}
	save(x: T): T {
		this.items.set(x.id, x);
		return x;
	}
	remove(id: Id): boolean {
		return this.items.delete(id);
	}
	get size() {
		return this.items.size;
	}
}
