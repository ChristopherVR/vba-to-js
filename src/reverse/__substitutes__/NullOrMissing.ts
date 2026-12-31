// Null and undefined of values that nothing says the type of.
function f(v: unknown): string {
	return v === null ? 'n' : v === undefined ? 'u' : typeof v;
}
class N {
	constructor(
		public v: number,
		public next: N | null = null,
	) {}
}
export function main(): void {
	console.log(
		f(null),
		f(undefined),
		f(1),
		f({}),
		f([]),
		f(new N(1).next),
		f(/x/.exec('a')),
		f('a'.match(/x/)),
		f([1].find((x) => x > 3)),
		f(new Map([['a', 1]]).get('b')),
	);
	const o = JSON.parse('{"a":null}');
	console.log(
		o.a === null,
		o.b === null,
		o.b === undefined,
		o.a === undefined,
		o.a == null,
		o.b == null,
	);
	let q: any;
	console.log(q === null, q === undefined);
	q = null;
	console.log(q === null, q !== null, q === undefined);
}
