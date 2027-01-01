export type Listener<E> = (event: E) => void;
export interface Events {
	change: { key: string; value: unknown };
	clear: { count: number };
}
export class Emitter<M extends object> {
	private readonly map = new Map<keyof M, Set<Listener<never>>>();
	on<K extends keyof M>(type: K, fn: Listener<M[K]>): () => void {
		const set = this.map.get(type) ?? new Set();
		set.add(fn as Listener<never>);
		this.map.set(type, set);
		return () => {
			set.delete(fn as Listener<never>);
		};
	}
	emit<K extends keyof M>(type: K, event: M[K]): number {
		let n = 0;
		for (const fn of this.map.get(type) ?? []) {
			(fn as Listener<M[K]>)(event);
			n++;
		}
		return n;
	}
	once<K extends keyof M>(type: K, fn: Listener<M[K]>): void {
		const off = this.on(type, (e) => {
			off();
			fn(e);
		});
	}
}
export class Cache<V> extends Emitter<Events> {
	#items: Record<string, { value: V; hits: number }> = {};
	constructor(private readonly limit = 2) {
		super();
	}
	set(key: string, value: V): void {
		if (!(key in this.#items) && Object.keys(this.#items).length >= this.limit) {
			const [oldest] = Object.entries(this.#items).sort(([, a], [, b]) => a.hits - b.hits);
			if (oldest) delete this.#items[oldest[0]];
		}
		(this.#items[key] ??= { value, hits: 0 }).value = value;
		this.emit('change', { key, value });
	}
	get(key: string): V | undefined {
		const item = this.#items[key];
		if (item) item.hits += 1;
		return item?.value;
	}
	clear(): void {
		const count = Object.keys(this.#items).length;
		this.#items = {};
		this.emit('clear', { count });
	}
	get keys(): string[] {
		return Object.keys(this.#items).sort();
	}
}
