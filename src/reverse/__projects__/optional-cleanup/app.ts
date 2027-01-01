// Methods whose result may be nothing, constants that are stored into, pairs of a Set.
type Cleanup = void | (() => void);
interface Part {
	start(log: string[]): Cleanup;
	name: string;
}
class Quiet implements Part {
	name = 'quiet';
	start(log: string[]): void {
		log.push('q');
	}
}
class Loud implements Part {
	name = 'loud';
	start(log: string[]) {
		log.push('l');
		return () => {
			log.push('-l');
		};
	}
}
class Maybe {
	name = 'maybe';
	constructor(private readonly on: boolean) {}
	start(log: string[]): string | undefined {
		if (this.on) return 'on';
		log.push('off');
		return undefined;
	}
}
interface Rule {
	check(n: number): string | void;
}
class Even implements Rule {
	check(n: number): string | void {
		if (n % 2) return 'odd ' + n;
	}
}
class Any2 implements Rule {
	check(_n: number) {}
}
const count = { n: 0, name: 'count' };
const next = (): number => ++count.n;
const kindOf = (v: unknown): string => {
	switch (v) {
		case 1:
			return 'one';
		case '1':
			return 'text';
		case true:
			return 'yes';
		default:
			return 'other';
	}
};
export function main(): void {
	console.log(next() + next(), count.n, count.name);
	console.log([1, '1', true, null].map(kindOf).join());
	for (const [a, b] of new Set(['x', 'y']).entries()) console.log(a + b);
	const log: string[] = [];
	const offs: (() => void)[] = [];
	for (const p of [new Quiet(), new Loud(), new Quiet()] as Part[]) {
		const off = p.start(log);
		if (off) offs.push(off);
		log.push(p.name);
	}
	offs.forEach((f) => f());
	console.log(log.join());
	const q = new Quiet();
	q.start(log);
	console.log(log.length);
	for (const r of [new Even(), new Any2()] as Rule[]) console.log(r.check(3) ?? 'fine');
	console.log(new Maybe(true).start(log), new Maybe(false).start(log));
}
