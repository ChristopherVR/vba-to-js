import { Bus } from './events';
export const LIMIT = 3;
export default class Counter extends Bus<{ change: { from: number; to: number }; full: number }> {
	#n = 0;
	get value() {
		return this.#n;
	}
	set value(v: number) {
		const from = this.#n;
		this.#n = Math.min(v, LIMIT);
		if (from !== this.#n) this.emit('change', { from, to: this.#n });
		if (this.#n === LIMIT) this.emit('full', this.#n);
	}
	bump(by = 1) {
		this.value += by;
		return this;
	}
}
