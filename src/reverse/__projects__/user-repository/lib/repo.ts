export interface Entity {
	readonly id: number;
}
export interface Repo<T extends Entity> {
	all(): readonly T[];
	byId(id: number): T | undefined;
	save(x: T): T;
	remove(id: number): boolean;
}
export class MemoryRepo<T extends Entity> implements Repo<T> {
	protected rows: T[] = [];
	constructor(seed: readonly T[] = []) {
		this.rows.push(...seed);
	}
	all() {
		return this.rows;
	}
	byId(id: number) {
		return this.rows.find((r) => r.id === id);
	}
	save(x: T) {
		const i = this.rows.findIndex((r) => r.id === x.id);
		if (i < 0) this.rows.push(x);
		else this.rows[i] = x;
		return x;
	}
	remove(id: number) {
		const n = this.rows.length;
		this.rows = this.rows.filter((r) => r.id !== id);
		return this.rows.length < n;
	}
}
export class CountingRepo<T extends Entity> extends MemoryRepo<T> {
	calls: Record<string, number> = {};
	private hit(k: string) {
		this.calls[k] = (this.calls[k] ?? 0) + 1;
	}
	override save(x: T) {
		this.hit('save');
		return super.save(x);
	}
	override byId(id: number) {
		this.hit('byId');
		return super.byId(id);
	}
}
