/** An object for each key, made once. */
export class Pool {
	static readonly #all = new Map<string, Pool>();
	#uses = 0;
	constructor(readonly key: string) {
		const known = Pool.#all.get(key);
		if (known) return known;
		Pool.#all.set(key, this);
	}
	use(): void {
		this.#uses++;
	}
	get used(): number {
		return this.#uses;
	}
	static get size(): number {
		return Pool.#all.size;
	}
}

/** Takes its values, or one that is made already. */
export class Config {
	private readonly data: Record<string, number> = {};
	constructor(from: Record<string, number> | Config) {
		if (from instanceof Config) return from;
		for (const [key, value] of Object.entries(from)) this.data[key] = value * 10;
	}
	get(key: string): number {
		return this.data[key] ?? -1;
	}
}
