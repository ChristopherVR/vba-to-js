// Objects of classes as plain objects: their keys, in, spread and JSON.
interface Pet {
	name: string;
}
class Dog implements Pet {
	constructor(
		public name: string,
		private age = 3,
	) {}
	bark() {
		return 'woof';
	}
	get years() {
		return this.age * 7;
	}
}
class Cat implements Pet {
	lives = 9;
	constructor(public name: string) {}
	purr() {
		return 'prr';
	}
}
const talk = (p: Dog | Cat) => ('bark' in p ? p.bark() : p.purr());
const any = (p: object, k: string) => k in p;
class Box<T> {
	items: T[] = [];
	label?: string;
	constructor(
		readonly w = 1,
		protected h = 2,
	) {}
}
export function main(): void {
	const d = new Dog('Rex'),
		c = new Cat('Tom');
	console.log(
		talk(d),
		talk(c),
		any(d, 'years'),
		any(c, 'years'),
		any({ a: 1 }, 'a'),
		any(c, 'lives'),
		'name' in d,
	);
	console.log(
		Object.keys(d),
		Object.values(c),
		Object.entries(d)
			.map(([k, v]) => `${k}=${v}`)
			.join('&'),
		JSON.stringify(d),
		JSON.stringify([c, { d }]),
	);
	const b = new Box<number>();
	b.items.push(1, 2);
	console.log(JSON.stringify(b), Object.keys(b).length, JSON.stringify(b, null, 1).length);
	const copy = { ...c, lives: 1 };
	console.log(copy, { ...d });
	const merged = Object.assign({}, c, { extra: true });
	console.log(merged);
}
