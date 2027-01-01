// `void`, and functions without a result where a value is wanted.
let n = 0;
const inc = (): number => ++n;
function bump(): void {
	n++;
}
function once(): void {
	if (n > 4) return void inc();
	n = 9;
}
class Tally {
	all: number[] = [];
	add(x: number): void {
		if (x < 0) return;
		this.all.push(x);
	}
	tally(x: number): void {
		this.all.push(x * 2);
	}
}
const fail = (m: string): never => {
	throw new Error(m);
};
const sink = () => {
	const lines: string[] = [];
	return { lines, log: (m: string) => void lines.push(m) };
};
export function main(): void {
	console.log(bump(), n);
	const x = bump();
	console.log(x, n);
	const o = { f: () => void inc(), g: () => void (n += 2) };
	o.f();
	o.g();
	console.log(n, void inc(), n, void 0);
	once();
	once();
	console.log(n, once(), n);
	const t = new Tally();
	console.log(t.tally(4), t.add(-1), t.all);
	const rows: number[] = [];
	const made = void rows.push(4);
	console.log(rows, made);
	const s = sink();
	s.log('a');
	s.log('b');
	console.log(s.lines);
	try {
		const y: number = fail('failed');
		console.log(y);
	} catch (e) {
		console.log((e as Error).message);
	}
	console.log(
		[1, 2].map((v) => void v),
		`${bump()}`,
	);
}
