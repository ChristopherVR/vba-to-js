// Fields and keys by name, counters that functions keep, and `arguments`.
class Settings {
	width = 1;
	height = 2;
	read(key: string): number {
		return (this as any)[key];
	}
	write(key: string, value: number): void {
		(this as any)[key] = value;
	}
}

interface Failure extends Error {
	code?: string;
}

function keyed(): void {
	const s = new Settings();
	s.write('width', 5);
	console.log(s.read('width') + s.read('height'));
	for (const k of Object.keys(s)) console.log(k, (s as any)[k]);
}

function owns(o: any, key: string | number): string {
	return `${Object.hasOwn(o, key)} ${o.hasOwnProperty('b')}`;
}

function counters(): void {
	let i: number;
	const late: (() => number)[] = [];
	for (i = 0; i < 3; i++) late.push(() => i);
	console.log(late.map((f) => f()));
}

function failures(): void {
	const e = new Error('no funds') as Failure;
	e.code = 'E_FUNDS';
	for (const thrown of [e, Object.assign(new Error('late'), { code: 'E_LATE' }), new Error('other')])
		try {
			throw thrown;
		} catch (x) {
			console.log((x as Error).message, (x as any).code);
		}
}

function joined(first: string, second?: string): string {
	let out = `${first}|${second ?? 'none'}|${arguments.length}`;
	for (let i = 2; i < arguments.length; i++) out += `|${arguments[i]}`;
	return out;
}

function* doubled(_first: number): Generator<number> {
	let i = 0;
	while (i < arguments.length) yield arguments[i++] * 2;
}

function equal(a: any, b: any): string {
	return `${a == b}${a != b}`;
}

function scoped(list: number[]): string {
	if (list.length) {
		var found = list[0];
		for (var n: number | undefined = 0; n < list.length; n++) {
			var last = list[n];
		}
	}
	return `${found} ${n!} ${last}`;
}

export function main(): void {
	keyed();
	console.log(owns({ a: 1, b: 2 }, 'a'), owns([1], 0), owns([1], 1), owns(new Settings(), 'width'));
	counters();
	failures();
	const many = joined as (...args: string[]) => string;
	console.log(joined('a'), joined('a', 'b'), many('a', 'b', 'c', 'd'));
	console.log([...(doubled as (...args: number[]) => Generator<number>)(1, 2, 3)]);
	for (const [a, b] of [
		['5', 5],
		[0, ''],
		[false, '0'],
		[null, undefined],
		[null, 0],
		['x', 0],
		[true, 1],
		['a', 'a'],
	])
		console.log(equal(a, b));
	console.log(scoped([4, 5]), scoped([]));
	console.log(Number.isSafeInteger(2 ** 53), Number.isSafeInteger(2 ** 53 - 1));
	console.log((0.5).toString(2), (-10.25).toString(16), (-255).toString(16), (2 ** 40).toString(16), (255).toString(8));
}
