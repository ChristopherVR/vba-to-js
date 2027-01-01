// Objects and functions looked up by a key that may not be there, and type arguments left out.
type Rule = { n: number };
type Step = (n: number) => number;
type Result<T, E = string> = { ok: true; value: T } | { ok: false; error: E };
interface Box<T = number> {
	v: T;
}
type Tree<T = string> = { value: T; kids?: Tree<T>[] };
const steps: Record<string, Step> = { a: (n) => n + 1 };
const rules: { [k: string]: { [j: string]: Rule } } = { a: { x: { n: 1 } } };
const loose: any = { a: { x: { n: 2 } } };
const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
const err = <E>(error: E): Result<never, E> => ({ ok: false, error });
const parse = (s: string): Result<number> => (/^\d+$/.test(s) ? ok(+s) : err(`bad ${s}`));
const chain = <T, U>(r: Result<T>, f: (t: T) => Result<U>): Result<U> => (r.ok ? f(r.value) : r);
const walk = (t: Tree, d = 0): string =>
	`${'-'.repeat(d)}${t.value.toUpperCase()}${(t.kids ?? []).map((k) => walk(k, d + 1)).join('')}`;
type State = 'idle' | 'busy';
const machine: Record<State, { [ev: string]: (log: string[]) => State }> = {
	idle: {
		start: (log) => {
			log.push('started');
			return 'busy';
		},
	},
	busy: { stop: () => 'idle' },
};
export function main(): void {
	for (const k of ['a', 'b']) {
		const f: Step | undefined = steps[k];
		console.log(k, f ? f(1) : 'none');
	}
	for (const k of ['x', 'y']) {
		const q = rules.a![k] as Rule | undefined;
		console.log(q ? q.n : 'none');
		let z: Rule | null = null;
		z = rules.a![k] ?? null;
		console.log(z);
		const s = loose.a[k] as Rule | undefined;
		console.log(s?.n, !!s);
	}
	const r = chain(parse('8'), (n) => (n > 5 ? err('big') : ok(n * 2)));
	if (r.ok) console.log(r.value);
	else console.log(r.error.toUpperCase());
	const list = chain(parse('4'), (n) => ok([n, n]));
	console.log(list);
	const b: Box = { v: 1.5 };
	console.log(b.v.toFixed(2), walk({ value: 'a', kids: [{ value: 'b', kids: [{ value: 'c' }] }] }));
	let state: State = 'idle';
	const log: string[] = [];
	for (const ev of ['start', 'start', 'stop']) {
		const act = machine[state][ev] as ((log: string[]) => State) | undefined;
		const next: State | undefined = act?.(log);
		if (next) state = next;
		else log.push(`no ${ev}`);
	}
	console.log(state, log);
}
