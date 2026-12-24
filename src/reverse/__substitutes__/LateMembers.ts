// An array that is a member of an object known only at run time.
class Animal {
	words = ['a', 'b'];
	name(): string { return 'animal'; }
	first(): string { return this.words[0]!; }
}
class Dog extends Animal { override name(): string { return 'dog'; } }
function peek(a: Animal, i: number): string { return a.words[i]!; }
export function main(): void {
	const d: Animal = new Dog();
	console.log(d.first(), peek(d, 1), d.words[0], d.words.length);
	const u: any = d;
	console.log(u.words[1]);
	d.words[1] = 'z';
	d.words.push('q');
	console.log(d.words.join());
}
