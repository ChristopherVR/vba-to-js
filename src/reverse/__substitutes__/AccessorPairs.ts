// Accessors whose types one of the two gives, that differ, and that take null.
class P {
	private _n: string | null = 'q';
	get name(): string | null {
		return this._n;
	}
	set name(v: string | null) {
		this._n = v;
	}
	get tag(): unknown {
		return 1;
	}
	set tag(v: unknown) {
		this._n = String(v);
	}
}
function nulls(): void {
	const t = new P();
	t.name = null;
	console.log(t.name);
	t.tag = null;
	t.tag = undefined;
	t.name = 'a';
	const o: { p: P } = { p: t };
	o.p.name = null;
	console.log(t.name === null);
}
class T {
	private _s = 1;
	private _n: string | null = null;
	static #k = 5;
	#p = 0;
	get size() {
		return this._s;
	}
	set size(v: number) {
		this._s = v;
	}
	get mixed(): number {
		return this._s;
	}
	set mixed(v: number | string) {
		this._s = typeof v === 'string' ? v.length : v;
	}
	get name(): string | null {
		return this._n;
	}
	set name(v) {
		this._n = v;
	}
	static get k() {
		return T.#k;
	}
	static set k(v: number) {
		T.#k = v * 2;
	}
	get #q() {
		return this.#p;
	}
	set #q(v: number) {
		this.#p = v + 1;
	}
	bump() {
		this.#q = this.#q + 1;
		this.#q++;
		return this.#q;
	}
	get other() {
		return new T();
	}
	set other(v: T) {
		this._s = v.size;
	}
}
export function main(): void {
	nulls();
	const t = new T();
	t.size += 4;
	t.mixed = 'abc';
	console.log(t.size, t.mixed + 1);
	t.name = 'x';
	console.log(t.name, (t.name = null));
	T.k = 4;
	T.k++;
	console.log(T.k, t.bump());
	const u = new T();
	u.size = 9;
	t.other = u;
	console.log(t.size, t.other.size);
}
