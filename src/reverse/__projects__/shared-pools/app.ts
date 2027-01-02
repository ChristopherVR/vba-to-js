import { Config, Pool } from './pools';

/** One object for the whole program: every later `new` gives the first one. */
class Journal {
	private static only?: Journal;
	private readonly lines: string[] = [];
	constructor(
		private readonly title: string,
		public level = 1,
	) {
		if (Journal.only) return Journal.only;
		Journal.only = this;
	}
	get label(): string {
		return `${this.title}/${this.level}`;
	}
	add(line: string): this {
		this.lines.push(line);
		return this;
	}
	get size(): number {
		return this.lines.length;
	}
}

export function main(): void {
	const first = new Journal('log');
	const second = new Journal('other', 5);
	first.add('a').add('b');
	second.add('c');
	console.log(first === second, first.size, second.label);

	const p = new Pool('x');
	const q = new Pool('x');
	const r = new Pool('y');
	p.use();
	q.use();
	console.log(p === q, p === r, q.used, r.used, Pool.size);

	const config = new Config({ a: 1, b: 2 });
	console.log(config.get('a'), new Config(config).get('b'), config.get('c'), p instanceof Pool);
}
