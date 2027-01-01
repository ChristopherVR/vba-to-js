// Lists that are changed through an interface: the class gets the caller's list, not a copy of it.
interface Sink {
	write(to: string[], text: string): void;
	count(to: string[]): number;
}
interface Rule {
	check: (found: string[]) => boolean;
}

class Plain implements Sink {
	write(to: string[], text: string): void {
		to.push(text);
	}
	count(to: string[]): number {
		to.push('#');
		return to.length;
	}
}

class Twice implements Sink {
	readonly own: string[] = [];
	constructor(private readonly inner: Sink) {}
	write(to: string[], text: string): void {
		this.inner.write(to, text);
		this.inner.write(this.own, text.toUpperCase());
	}
	count(to: string[]): number {
		return this.inner.count(to) * 2;
	}
}

class Held implements Rule {
	constructor(private readonly word: string) {}
	check = (found: string[]): boolean => {
		found.push(this.word);
		return found.length > 1;
	};
}

class Method implements Rule {
	check(found: string[]): boolean {
		found.push('method');
		return false;
	}
}

interface Box {
	lines: string[];
}

export function main(): void {
	const plain: Sink = new Plain();
	const twice = new Twice(plain);
	const log: string[] = [];
	plain.write(log, 'a');
	console.log(plain.count(log), log.join());
	const box: Box = { lines: [] };
	const sinks: Sink[] = [plain, twice];
	sinks.forEach((s) => s.write(box.lines, 'b'));
	console.log(box.lines.join(), twice.own.join(), twice.count(box.lines));
	const rows: string[][] = [[], []];
	for (const r of rows) plain.write(r, 'r');
	plain.write(rows[1]!, 's');
	console.log(JSON.stringify(rows));
	const byName = new Map<string, string[]>([['k', []]]);
	plain.write(byName.get('k')!, 'm');
	console.log(byName.get('k')!.join());
	const rules: Rule[] = [new Held('field'), new Method()];
	const found: string[] = [];
	console.log(rules.map((r) => r.check(found)).join(), found.join());
}
