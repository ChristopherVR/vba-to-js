// Generators, tagged templates and Promise.all.
function* range(from: number, to: number): Generator<number> {
	for (let i = from; i < to; i++) {
		if (i === 3) continue;
		yield i;
	}
}
function* both(n = 2): Generator<number> {
	yield* range(0, 3);
	yield 100;
	if (n > 1) return;
	yield 5;
}
class Tree {
	constructor(private items: string[]) {}
	*walk(): IterableIterator<string> {
		for (const i of this.items) yield i.toUpperCase();
	}
}
function tag(strings: TemplateStringsArray, ...values: number[]): string {
	let out = '';
	for (let i = 0; i < strings.length; i++) {
		out += strings[i];
		if (i < values.length) out += '<' + values[i] + '>';
	}
	return out;
}
async function later(n: number): Promise<number> {
	return n * 2;
}
export async function main(): Promise<void> {
	let sum = 0;
	for (const n of range(1, 6)) sum += n;
	console.log(sum, [...both()].length, [...range(0, 5)].join('-'));
	for (const s of new Tree(['a', 'b']).walk()) console.log(s);
	const v = 7;
	console.log(tag`a${v}b${v + 1}c`, String.raw`x\n${v}`);
	const all = await Promise.all([1, 2, 3].map((n) => later(n)));
	console.log(all.join(','), await Promise.resolve(4));
}
