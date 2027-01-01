// Object.assign into an object of a class.
class Person {
	name = '';
	age = 0;
	tags: string[] = [];
	constructor(init: Partial<Person> = {}) {
		Object.assign(this, init);
	}
	with(change: Partial<Person>) {
		return Object.assign(new Person(this), change);
	}
}
export function main(): void {
	const p = new Person({ name: 'Ann', tags: ['x'] });
	const q = p.with({ age: 4 });
	console.log(p, q, q instanceof Person, JSON.stringify(q), new Person().age);
}
