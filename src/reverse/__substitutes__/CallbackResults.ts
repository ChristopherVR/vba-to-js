// Functions that only call `push`, `set` and the like still give what those give, wherever they are
// kept; and a list is changed in place, also where what is added comes from a function.
type Api = { get(): number };
type Step = (text: string) => void;
type Wrap = (api: Api) => (next: Step) => Step;
type Handlers = { [name: string]: (x: number) => void };

const log: string[] = [];
const logger: Wrap =
	({ get }) =>
	(next) =>
	(text) => {
		log.push(`${text}:${get()}`);
		next(text);
		log.push('=');
	};

const seen: number[] = [];
const byKey = new Map<string, number>();
const handlers: Handlers = { a: (x) => seen.push(x), b: (x) => byKey.set('k', x) };
const setter = (k: string) => (v: number) => byKey.set(k, v);
const key = 'twice';

function counter(start: number) {
	const base = { kind: 'counter', say: (n: string): string => 'hi ' + n };
	let count = start;
	return {
		...base,
		start,
		next(): number {
			return ++count;
		},
		[key](n: number) {
			return n * 2;
		},
	};
}

export async function main(): Promise<void> {
	logger({ get: () => 3 })((text) => log.push('n' + text))('x');
	console.log(log.join(' '), log);
	handlers.a!(1);
	handlers.b!(2);
	console.log(setter('z')(3).size, byKey, seen);
	const on = (f: () => unknown): unknown => f();
	const host = {
		on(f: () => number) {
			return f();
		},
	};
	console.log(
		on(() => seen.push(0)),
		on(() => byKey.set('q', 1)) === byKey,
		host.on(() => seen.push(0)),
	);
	const all = [() => seen.pop(), () => seen.push(1), () => seen.unshift(7)];
	console.log(
		all.map((f) => f()),
		seen,
	);
	const c = counter(4);
	console.log(c.say('x'), c.next(), c.next(), c.start, c.twice(4), Object.keys(c));
	console.log(await Promise.resolve(1).then((x) => seen.push(x)));
}
