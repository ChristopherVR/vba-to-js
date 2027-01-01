import { shown } from './items';
import { Logged, Stamped } from './mix';
class Thing {
	constructor(
		public name: string,
		readonly size = 2,
	) {}
	area(): number {
		return this.size ** 2;
	}
}
class Box extends Logged(Stamped(Thing)) {
	constructor(name: string) {
		super(name, 5);
	}
	override area(): number {
		return super.area() + 1;
	}
}
const Plain = Stamped(Thing);
class Two extends Plain {
	twice() {
		return this.size * 2;
	}
}
export function main(): void {
	console.log(shown());
	const b = new Box('b'),
		t = new Two('t'),
		p = new Plain('p', 9);
	console.log(b.log('hi').lines, b.area(), b.stamp, b.age());
	console.log(t.twice(), t.stamp, t.name, p.area(), p instanceof Thing, b instanceof Thing);
}
