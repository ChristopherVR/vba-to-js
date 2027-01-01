// Objects that never change: each method that would change one gives a copy of it.
export interface Counter {
	readonly name: string;
	readonly n: number;
	inc(by?: number): Counter;
	renamed(name: string): Counter;
	show(): string;
}

export const counter = (name: string, n = 0): Counter => ({
	name,
	n,
	inc(by = 1) {
		return { ...this, n: this.n + by };
	},
	renamed(to) {
		return Object.assign({}, this, { name: to });
	},
	show() {
		return `${this.name}=${this.n}`;
	},
});

export const reset = (c: Counter): Counter => ({ ...c, n: 0 });
