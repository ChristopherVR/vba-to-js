// Texts of errors, calls through casts, `$&` in replacements and typed `reduce`.
class AppError extends Error {
	constructor(
		m: string,
		readonly code: number,
	) {
		super(m);
		this.name = 'AppError';
	}
}
class Loud extends Error {
	override toString(): string {
		return 'LOUD ' + this.message;
	}
}
type S = 'a' | 'b';
type Unary = (x: number) => number;
export function main(): void {
	for (const f of [
		() => {
			throw new RangeError('r');
		},
		() => {
			throw new AppError('m', 3);
		},
		() => {
			throw new Error('plain');
		},
		() => {
			throw new Error();
		},
		() => {
			throw 'text';
		},
		() => {
			throw new Loud('x');
		},
	]) {
		try {
			f();
		} catch (e) {
			console.log(String(e), `${e}`, 'E ' + e);
		}
	}
	try {
		throw new TypeError('t');
	} catch (e) {
		console.log(`${e}`);
	}
	try {
		throw new Error('q');
	} catch (err) {
		console.log('failed: ' + err);
	}
	try {
		throw new RangeError('z');
	} catch (e: any) {
		console.log(e.toString(), String(e).length);
	}
	const made = new RangeError('w');
	console.log(String(made), `${made}`, made + '!', made.toString());
	const m2: Error | null = made;
	console.log(`${m2}`, [made, new AppError('k', 1)].join('; '));
	console.log(
		'aXbX'.replace('X', '$&$&'),
		'aXbX'.replaceAll('X', '$$'),
		'aXb'.replace('X', "[$`|$']"),
		'cost'.replace('cost', '$5'),
	);
	const p = '$&!';
	console.log(
		'abc'.replace('b', p),
		'abc'.replace('b', () => '$&'),
		'abcb'.replaceAll('b', (s) => s.toUpperCase()),
		'abcb'.replace('b', (s, i) => s + i),
	);
	console.log(
		(['a', 'b'] as S[]).reduce<S[]>((h, e) => [...h, h.at(-1)!, e], ['a']).join(),
		[1, 2, 3].reduce<Record<string, number[]>>((o, n) => {
			(o[n % 2 ? 'odd' : 'even'] ??= []).push(n);
			return o;
		}, {}),
		[1, 2].reduce<string>((s, n) => s + n, ''),
		[3, 4].reduce<Map<number, string>>((m, n) => m.set(n, 'v' + n), new Map()).size,
	);
	const u: any = { list: [1, 2, 3], s: 'hey' };
	console.log(u.list.at(-1), u.s.at(0), u.list.at(9), u.s.at(-1));
	const t: Record<string, Unary> = { dbl: (x) => x * 2, inc: (x) => x + 1 };
	const v: Record<string, unknown> = t;
	console.log(
		(v['dbl'] as Unary)(4),
		(t.inc as Unary)(4),
		t['dbl']!(5),
		(<Unary>v['inc'])(1),
		(v.dbl as unknown as Unary)(7),
	);
}
