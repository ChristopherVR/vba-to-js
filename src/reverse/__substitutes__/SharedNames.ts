// Enum members named like functions, options that may be a function, and digits in a variable.
enum Op {
	Add,
	Sub,
	Entries,
	ToText = 'txt',
}
enum Kind {
	Main = 1,
	Other,
}
function add(a: number, b: number): number {
	return a + b;
}
const sub = (a: number, b: number) => a - b;
function entries(): string {
	return 'e';
}
const apply = (o: Op, a: number, b: number): number | string => {
	switch (o) {
		case Op.Add:
			return add(a, b);
		case Op.Sub:
			return sub(a, b);
		case Op.Entries:
			return entries();
		default:
			return `${o}`;
	}
};
type Opt = { d: number } | (() => number);
const dig = (o: Opt | number): number =>
	typeof o === 'function' ? o() : typeof o === 'object' ? o.d : o;
export function main(): void {
	console.log(
		apply(Op.Add, 1, 2),
		apply(Op.Sub, 5, 2),
		apply(Op.Entries, 0, 0),
		apply(Op.ToText, 0, 0),
		Kind.Main,
		Kind[2],
	);
	for (const d of [0, 1, 3]) console.log((2.34567).toFixed(d), (-1.5).toFixed(d));
	console.log(
		dig({ d: 2 }),
		dig(() => 3),
		dig(4),
	);
	try {
		(1).toFixed(dig(101));
	} catch (e) {
		console.log((e as Error).message);
	}
	console.log([1.234, 5].map((n) => n.toFixed(dig(2))));
}
