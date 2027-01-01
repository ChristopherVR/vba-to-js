type Ctor<T = object> = new (...args: any[]) => T;
const Named = <B extends Ctor>(Base: B) =>
	class extends Base {
		label = 'n';
		rename(s: string) {
			this.label = s;
			return this;
		}
	};
const Ticking = <B extends Ctor>(Base: B) =>
	class extends Base {
		#n = 0;
		tick() {
			return ++this.#n;
		}
	};
class Base {
	constructor(readonly id = 1) {}
}
class Item extends Ticking(Named(Base)) {
	show() {
		return `${this.label}#${this.id}@${this.tick()}`;
	}
}
export const shown = (): string[] => {
	const i = new Item(7);
	return [i.show(), i.rename('z').show()];
};
