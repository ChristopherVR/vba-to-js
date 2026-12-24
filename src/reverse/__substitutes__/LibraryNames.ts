// Names of the program that VBA's library has too: the library is named where one hides it.

enum Side {
	Left = 1,
	Right,
	Space,
}

class Timer {
	left = 0;
	private trim = ' t ';
	constructor(public format: string) {}
	get round(): number {
		return Math.round(this.left);
	}
	set round(v: number) {
		this.left = v + 0.4;
	}
	replace(a: string): string {
		return this.format.replace('a', a) + this.trim.trim() + this.left.toFixed(1);
	}
	split(): string[] {
		return `${this.format},${this.replace('z')}`.split(',');
	}
	isObject(v: unknown): boolean {
		return typeof v === 'object' && this.split().length > 0;
	}
}

class Collection {
	items: number[] = [];
	add(n: number): number {
		return this.items.push(n);
	}
}

const now = 5;
let rnd = 'module';

function join(a: string, b: string): string {
	return `${a}+${b}`;
}

function replace(text: string, mid: string): string {
	return text.replace('b', mid).split('').join('.') + mid.substring(1, 2);
}

function instr(left: string, right: string): number {
	return left.indexOf(right) + left.slice(0, 1).length;
}

function iif(err: number, vbCrLf = 'line'): string {
	try {
		if (err > 1) throw new Error(`bad ${err}`);
		return err === 0 ? vbCrLf : 'one\n'.trim();
	} catch (error) {
		return (error as Error).message;
	}
}

function str(value: { left: number; join: string }): string {
	const { left, join } = value;
	return `${left}${join}${JSON.stringify(value)}`;
}

export function main(): void {
	const xs = [3, 1, 2];
	console.log(xs.join(), join('a', 'b'), replace('abc', 'xyz'), instr('hello', 'l'));
	console.log(iif(0), iif(1), iif(2), iif(0, 'given'));
	console.log(Side.Left, Side.Right, Side.Space, 'pad'.padStart(5) + '|', 'abc'.slice(0, 2));
	const timer = new Timer('cat');
	timer.round = 2;
	console.log(timer.round, timer.left, timer.replace('u'), timer.split().join('/'), timer.isObject(timer));
	const c = new Collection();
	console.log(c.add(4), c.items.join());
	const left = 'local';
	const len = left.length;
	let asc = 0;
	for (const chr of left) asc += chr.charCodeAt(0);
	console.log(left.toUpperCase(), len, asc, now, rnd, String.fromCharCode(65));
	rnd = left.substring(1);
	console.log(rnd, str({ left: 1, join: 'j' }));
	const format = (n: number, round = 1): string => `${n}~${round}`;
	const typename: unknown = 'x';
	console.log(format(1.25, 2), format(2), typeof typename, Number('12') + 1);
	const isempty = new Map<string, number>([['vbnullstring', 1]]);
	console.log(isempty.get('nothing') ?? 'none', isempty.get('vbnullstring'), [...isempty.keys()].join());
	const sorted = [...xs].sort((space, ubound) => space - ubound);
	console.log(sorted.map((val, hex) => val * hex).join('-'), Math.floor(2.7), Math.sqrt(16));
}
