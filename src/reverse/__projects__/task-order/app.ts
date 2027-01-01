// A scheduler with topological order, memoised functions and generators.
type Task = { id: string; needs?: string[]; cost: number };
const memo = <A extends string | number, R>(f: (a: A) => R) => {
	const seen = new Map<A, R>();
	return Object.assign(
		(a: A): R => {
			if (!seen.has(a)) seen.set(a, f(a));
			return seen.get(a) as R;
		},
		{ size: () => seen.size },
	);
};
function order(tasks: readonly Task[]): Task[] {
	const by = new Map(tasks.map((t) => [t.id, t] as const));
	const state = new Map<string, 'open' | 'done'>();
	const out: Task[] = [];
	const visit = (id: string, path: readonly string[]): void => {
		const s = state.get(id);
		if (s === 'done') return;
		if (s === 'open') throw new Error(`cycle ${[...path, id].join('>')}`);
		const t = by.get(id);
		if (!t) throw new Error(`unknown ${id}`);
		state.set(id, 'open');
		t.needs?.forEach((n) => visit(n, [...path, id]));
		state.set(id, 'done');
		out.push(t);
	};
	tasks.forEach((t) => visit(t.id, []));
	return out;
}
function* chunks<T>(xs: Iterable<T>, n: number): Generator<T[], number> {
	let buf: T[] = [];
	let made = 0;
	for (const x of xs) {
		buf.push(x);
		if (buf.length === n) {
			yield buf;
			made++;
			buf = [];
		}
	}
	if (buf.length) {
		yield buf;
		made++;
	}
	return made;
}
const zip = <A, B>(a: readonly A[], b: readonly B[]): [A, B][] =>
	a.slice(0, Math.min(a.length, b.length)).map((x, i) => [x, b[i]!]);
const groupBy = <T, K extends string>(xs: readonly T[], f: (x: T) => K) =>
	xs.reduce(
		(m, x) => {
			(m[f(x)] ||= []).push(x);
			return m;
		},
		{} as Record<K, T[]>,
	);
export function main(): void {
	const tasks: Task[] = [
		{ id: 'test', needs: ['build'], cost: 4 },
		{ id: 'build', needs: ['fetch', 'gen'], cost: 7 },
		{ id: 'fetch', cost: 2 },
		{ id: 'gen', needs: ['fetch'], cost: 1 },
	];
	const o = order(tasks);
	console.log(o.map((t) => t.id));
	const finish = memo((id: string): number => {
		const t = tasks.find((x) => x.id === id)!;
		return t.cost + Math.max(0, ...(t.needs ?? []).map((n) => finish(n)));
	});
	console.log(finish('test'), finish.size());
	for (const bad of [
		[
			{ id: 'a', needs: ['b'], cost: 1 },
			{ id: 'b', needs: ['a'], cost: 1 },
		],
		[{ id: 'a', needs: ['z'], cost: 1 }],
	])
		try {
			order(bad);
		} catch (e) {
			console.log((e as Error).message);
		}
	console.log([...chunks('abcdefg', 3)].map((c) => c.join('')));
	const g = chunks([1, 2, 3], 2);
	let r = g.next();
	while (!r.done) {
		console.log(r.value);
		r = g.next();
	}
	console.log(
		r.value,
		zip([1, 2, 3], ['a', 'b']),
		groupBy(o, (t) => (t.cost > 3 ? 'big' : 'small')),
	);
}
