// What a library call is given runs once: chained stores, callbacks inside an argument, counted calls.
let n = 0;
const tick = (): number => ++n;
const source = (): number[] => {
	n++;
	return [1, 2];
};
const open = (): any => {
	n++;
	return [3, 4];
};
const made = (): Map<string, number> => {
	n++;
	return new Map<string, number>();
};
const lists = new Map<string, number[]>([['k', [1]]]);
const held = (): Map<string, number[]> => {
	n++;
	return lists;
};

const COLUMNS = [
	['room', 4],
	['from', 8],
] as const;

function parse(line: string): Record<string, string> {
	let at = 0;
	return Object.fromEntries(
		COLUMNS.map(([name, width]) => {
			const value = line.slice(at, at + width).trim();
			at += width;
			return [name, value];
		}),
	);
}

function chained(): void {
	const seen = new Set<number>().add(1).add(2).add(1);
	console.log(seen.size, seen.has(2), seen.add(5).size, [...seen].join());
	const ages = made().set('ann', 30).set('bob', tick());
	console.log(ages.size, ages.get('ann'), ages.get('bob'), n);
	const count = (m: Map<string, number>): number => m.set('z', 1).size;
	console.log(count(ages), ages.set('q', 2) === ages);
	held().set('q', []).get('q')!.push(7);
	console.log(n, lists.size, lists.get('q')!.join());
}

function counted(): void {
	n = 0;
	const byName = Object.fromEntries(['a', 'b'].map((x) => [x, tick()]));
	console.log(byName.a, byName.b, n);
	console.log(Object.keys(Object.fromEntries([1, 2].map((x) => [x, tick()]))).join(), n);
	console.log(Array.from(source(), (x) => x + 1).join(), n);
	open().forEach((x: number, i: number) => console.log(x, i));
	console.log(n);
}

export function main(): void {
	const { room, from } = parse('101 20240227');
	console.log(room, from);
	chained();
	counted();
}
