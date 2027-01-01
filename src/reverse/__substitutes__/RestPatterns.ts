// Rest parameters that are taken apart where they stand, and functions of the library as defaults.
type Size = [name: string, size?: number];
type Same = (a: unknown, b: unknown) => boolean;
const label = (...[name, size = 3]: Size) => `${name}${size}`;
function pick(...[a, , b, ...more]: [number, string, number?, ...string[]]) {
	return [a, b ?? 'none', more.length];
}
class Point {
	sum(...[{ x }, [y = 0]]: [{ x: number }, number[]]): number {
		return x + y;
	}
}
const apply = (n: number, f: (n: number) => number = Math.sqrt) => f(n);
const isSet = (s: string, test: (s: string) => boolean = Boolean) => test(s);
const watch = <T>(...[read, same = Object.is]: [read: () => T, same?: Same]) => {
	let last: T | undefined;
	return (): boolean => {
		const now = read();
		const changed = !same(last, now);
		last = now;
		return changed;
	};
};

export function main(): void {
	console.log(label('a'), label('b', 1));
	const given: Size[] = [['c', 9], ['d']];
	for (const size of given) console.log(label(...size));
	console.log(pick(1, 'q'), pick(1, 'q', 2, 'r', 's'));
	console.log(new Point().sum({ x: 1 }, [2]), new Point().sum({ x: 1 }, []));
	console.log(
		apply(9),
		apply(9, (n) => n * 2),
		isSet(''),
		isSet('x'),
	);
	let n = 1;
	const moved = watch(() => n);
	console.log(moved(), moved());
	n++;
	console.log(moved());
	const rows = [{ id: 'a', needs: ['b'] }, { id: 'b' }];
	const left = new Map(rows.map((r) => [r.id, { ...r, needs: new Set(r.needs) }]));
	for (const r of left.values()) console.log(r.id, r.needs.size, r.needs.has('b'));
}
