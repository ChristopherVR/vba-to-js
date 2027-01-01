export type Ctor<T = object> = new (...args: any[]) => T;
let stamp = 0;
const nextStamp = (): number => ++stamp;
export const Stamped = <B extends Ctor>(Base: B) =>
	class extends Base {
		readonly stamp = nextStamp();
		age(): number {
			return stamp - this.stamp;
		}
	};
export function Logged<B extends Ctor<{ name: string }>>(Base: B) {
	return class LoggedClass extends Base {
		readonly lines: string[] = [];
		constructor(...args: any[]) {
			super(...args);
			this.log('made');
		}
		log(s: string): this {
			this.lines.push(`${this.name}: ${s}`);
			return this;
		}
	};
}
