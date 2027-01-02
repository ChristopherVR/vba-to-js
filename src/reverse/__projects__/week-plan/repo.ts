import type { Repo } from './types';

let clock = 5;
export const tick = (): number => ++clock;

export abstract class Base<T> implements Repo<T> {
	protected readonly items: T[] = [];
	abstract readonly title: string;
	add(x: T): number {
		return this.items.push(x);
	}
	get size(): number {
		return this.items.length;
	}
}
