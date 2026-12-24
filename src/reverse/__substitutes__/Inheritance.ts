// Classes that extend others, static members and blocks, and private names.
abstract class Animal {
	static count = 0;
	static #made: string[] = [];
	protected legs = 4;
	#secret = 'x';
	constructor(public name: string) {
		Animal.count++;
		Animal.#made.push(name);
	}
	abstract sound(): string;
	speak(): string {
		return this.name + ' says ' + this.sound();
	}
	get label(): string {
		return '[' + this.name + ']';
	}
	reveal(other: Animal): string {
		return this.#secret + other.#secret + this.legs;
	}
	static list(): string {
		return this.#made.join(',');
	}
	static create(kind: string): Animal {
		return kind === 'dog' ? new Dog('made') : new Cat('made');
	}
}
class Dog extends Animal {
	tricks: string[] = [];
	constructor(name: string) {
		super(name + '!');
		this.tricks.push('sit');
	}
	sound(): string {
		return 'woof';
	}
	override speak(): string {
		return super.speak() + ' (' + this.tricks.length + ')';
	}
}
class Puppy extends Dog {
	override sound(): string {
		return 'yip ' + super.sound();
	}
	override get label(): string {
		return 'puppy ' + super.label;
	}
}
class Cat extends Animal {
	sound(): string {
		return 'meow';
	}
}
class Money {
	#cents: number;
	static readonly zero = new Money(0);
	static readonly unit = 'EUR';
	static rate = 2;
	static {
		Money.rate = Money.rate * 2;
	}
	constructor(cents: number) {
		this.#cents = cents;
	}
	get cents(): number {
		return this.#cents;
	}
	#double(): number {
		return this.#cents * Money.rate;
	}
	twice(): number {
		return this.#double();
	}
}
function show(a: Animal): void {
	console.log(a.speak(), a.label, a instanceof Dog, a instanceof Animal, a instanceof Puppy);
}
export function main(): void {
	const all: Animal[] = [new Dog('Rex'), new Cat('Tom'), new Puppy('Bit')];
	for (const a of all) show(a);
	console.log(Animal.count, Animal.list());
	console.log(all[0]!.reveal(all[1]!));
	const d = Animal.create('dog');
	console.log(d.speak(), Dog.count);
	const m = new Money(5);
	console.log(m.cents, m.twice(), Money.zero.cents, Money.unit, Money.rate);
}
