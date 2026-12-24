// typeof of a value whose type is not known, and of one whose type is.

class C {
	x = 1;
}
function kinds(v: unknown): string {
	return [
		typeof v,
		typeof v === 'object',
		typeof v === 'function',
		typeof v === 'undefined',
		typeof v === 'number',
		typeof v === 'bigint',
		typeof v === 'symbol',
		typeof v === 'string',
		typeof v === 'boolean',
		typeof v !== 'object',
	]
		.map((x) => `${x}`)
		.join();
}
function kinds2(v: any): string {
	return `${typeof v} ${typeof v === 'object'} ${typeof v === 'function'}`;
}
export function main(): void {
	const vals: unknown[] = [
		[1],
		null,
		undefined,
		new Date(2020, 1, 1),
		5n,
		Symbol('a'),
		() => 1,
		new C(),
		{ a: 1 },
		new Map(),
		/x/,
		'a',
		1,
		true,
		kinds,
	];
	vals.forEach((v, i) => console.log(i, kinds(v), kinds2(v)));
	const f = (): number => 2;
	const a = [1];
	const d = new Date(2020, 1, 1);
	const c = new C();
	const o = { z: 1 };
	console.log(
		typeof f,
		typeof f === 'function',
		typeof f === 'object',
		typeof a,
		typeof a === 'object',
	);
	console.log(
		typeof d,
		typeof d === 'object',
		typeof c,
		typeof c === 'object',
		typeof c === 'function',
		typeof o === 'object',
	);
	console.log(
		typeof kinds,
		typeof kinds === 'function',
		typeof null,
		typeof 3n,
		typeof 3n === 'bigint',
	);
	const n: string | null = o.z > 5 ? 'a' : null;
	console.log(typeof n, typeof n === 'object', typeof n === 'string');
	const sy = Symbol('k');
	console.log(typeof sy, typeof sy === 'symbol', typeof sy === 'object');
	const m: Map<string, number[]> = new Map([['a', [1]]]);
	console.log(
		typeof m.get('a') === 'object',
		typeof m.get('b') === 'object',
		typeof m.get('b') === 'undefined',
	);
}
