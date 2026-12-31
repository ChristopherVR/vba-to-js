// Names that VBA reads as a statement of its own at the start of a line: go, line, name, width.
class Pen {
	width = 1;
	private marks: string[] = [];
	name(text: string): void {
		this.marks.push(text);
	}
	line(): this {
		this.marks.push('-'.repeat(this.width));
		return this;
	}
	go(steps: number, ...rest: string[]): void {
		this.width = steps;
		this.name(`go(${steps})`);
		this.line();
		for (const text of rest) this.name(text);
	}
	error(): string {
		return this.marks.join(' ');
	}
}
let total = 0;
function go(n: number, by = 1): void {
	total += n * by;
}
function line(): void {
	console.log('line', total);
}
function mid(a: number, b: number): number {
	return (a + b) / 2;
}
function error(message: string): void {
	console.log(`error: ${message}`);
}
export function main(): void {
	go(2);
	go(-1, 3);
	line();
	if (total < 0) go(5);
	else line();
	mid(1, 2);
	error('a "b", (c)');
	const pen = new Pen();
	pen.go(3, 'x', 'y');
	pen.line().name('z');
	console.log(pen.error(), pen.width);
	const width = [1, 2, 3];
	width[1] = 5;
	width[0]!++;
	width[2]! += mid(2, 4);
	const name: string[] = ['a', 'b'];
	name[0] = name[1]!;
	name.push('c');
	const pens = [new Pen(), new Pen()];
	pens[1]!.go(2);
	const lines = [pens];
	lines[0]![0]!.name('q');
	let property = 1;
	property += 2;
	const mids: Record<string, number> = {};
	mids['a'] = property;
	console.log(width.join(), name.join(), pens.map((p) => p.error()).join('/'), mids['a']);
	for (const step of [1, 2]) go(step);
	line();
	try {
		error('first');
		throw new Error('second');
	} catch (e) {
		error((e as Error).message);
	}
}
