export class EmptyError extends Error {
	constructor() {
		super('empty');
		this.name = 'EmptyError';
	}
}
export class Stack<T> {
	#items: T[] = [];
	push(...xs: T[]): this {
		this.#items.push(...xs);
		return this;
	}
	pop(): T {
		if (!this.#items.length) throw new EmptyError();
		return this.#items.pop()!;
	}
	get size(): number {
		return this.#items.length;
	}
	toArray(): T[] {
		return [...this.#items];
	}
}
