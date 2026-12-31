// Undo and redo over lists that commands keep, and an object that is in several groups.
interface Command {
	run(): void;
	undo(): void;
	label: string;
}
const insert = (doc: string[], at: number, line: string): Command => ({
	label: `insert ${line}`,
	run: () => {
		doc.splice(at, 0, line);
	},
	undo: () => {
		doc.splice(at, 1);
	},
});
const remove = (doc: string[], at: number): Command => {
	let gone: string[] = [];
	return {
		label: `remove ${at}`,
		run() {
			gone = doc.splice(at, 1);
		},
		undo() {
			doc.splice(at, 0, ...gone);
		},
	};
};
class History {
	private readonly past: Command[] = [];
	private readonly future: Command[] = [];
	do(c: Command): void {
		c.run();
		this.past.push(c);
		this.future.length = 0;
	}
	private move(from: Command[], to: Command[], f: (c: Command) => void): string {
		const c = from.pop();
		if (!c) return '-';
		f(c);
		to.push(c);
		return c.label;
	}
	undo(): string {
		return this.move(this.past, this.future, (c) => c.undo());
	}
	redo(): string {
		return this.move(this.future, this.past, (c) => c.run());
	}
}
export function main(): void {
	const doc = ['a', 'b'];
	const h = new History();
	const seen = doc;
	h.do(insert(doc, 1, 'x'));
	h.do(insert(doc, 0, 'y'));
	h.do(remove(doc, 2));
	console.log(
		doc.join(''),
		seen.join(''),
		h.undo(),
		doc.join(''),
		h.undo(),
		doc.join(''),
		h.redo(),
		seen.join(''),
	);
	h.do(remove(doc, 0));
	console.log(h.redo(), h.undo(), h.undo(), h.undo(), h.undo(), doc);
	const groups: Record<string, number[]> = { odd: [], all: [] };
	const both = groups['all']!;
	groups['any'] = both;
	for (let i = 1; i <= 5; i++) {
		both.push(i);
		if (i % 2) groups['odd']!.push(i);
	}
	console.log(
		groups,
		Object.keys(groups).map((k) => groups[k]!.length),
	);
	delete groups['all'];
	both.pop();
	console.log(JSON.stringify(groups));
	const pairs: [string, number[]][] = Object.entries(groups);
	pairs[0]![1].push(77);
	console.log(groups['odd'], pairs.length);
}
