// Middleware, memoized selectors and a history of states.
type State = Readonly<{ n: number; log: readonly string[]; user: { name: string } | null }>;
type Act = { type: 'inc'; by?: number } | { type: 'login'; name: string } | { type: 'logout' };
type Mw = (s: Store) => (next: (a: Act) => Act) => (a: Act) => Act;
const reduce = (s: State, a: Act): State => {
	switch (a.type) {
		case 'inc':
			return { ...s, n: s.n + (a.by ?? 1) };
		case 'login':
			return { ...s, user: { name: a.name } };
		case 'logout':
			return { ...s, user: null };
	}
};
class Store {
	private past: State[] = [];
	private subs: ((s: State, prev: State) => void)[] = [];
	dispatch: (a: Act) => Act;
	constructor(
		private s: State,
		...mw: Mw[]
	) {
		this.dispatch = mw
			.map((m) => m(this))
			.reduceRight(
				(next, m) => m(next),
				(a: Act) => {
					const prev = this.s;
					this.past.push(prev);
					this.s = reduce(prev, a);
					this.subs.forEach((f) => f(this.s, prev));
					return a;
				},
			);
	}
	get state() {
		return this.s;
	}
	subscribe(f: (s: State, prev: State) => void) {
		this.subs.push(f);
		return () => {
			this.subs = this.subs.filter((g) => g !== f);
		};
	}
	undo() {
		const p = this.past.pop();
		if (p) this.s = p;
		return !!p;
	}
}
const memo = <A, R>(pick: (s: State) => A, f: (a: A) => R) => {
	let last: { a: A; r: R } | undefined;
	let hits = 0;
	return Object.assign(
		(s: State): R => {
			const a = pick(s);
			if (last && last.a === a) {
				hits++;
				return last.r;
			}
			last = { a, r: f(a) };
			return last.r;
		},
		{ hits: () => hits },
	);
};
export function main(): void {
	const seen: string[] = [];
	const logger: Mw = (s) => (next) => (a) => {
		const before = s.state.n;
		const r = next(a);
		seen.push(`${a.type}:${before}>${s.state.n}`);
		return r;
	};
	const twice: Mw = () => (next) => (a) => (a.type === 'inc' && a.by === 0 ? a : next(a));
	const st = new Store({ n: 0, log: [], user: null }, logger, twice);
	const off = st.subscribe((s, p) => seen.push(`sub ${s.n - p.n}`));
	st.dispatch({ type: 'inc' });
	st.dispatch({ type: 'inc', by: 5 });
	st.dispatch({ type: 'inc', by: 0 });
	off();
	st.dispatch({ type: 'login', name: 'ann' });
	const upper = memo(
		(s) => s.user,
		(u) => u?.name.toUpperCase() ?? 'NONE',
	);
	console.log(upper(st.state), upper(st.state), upper.hits());
	console.log(seen, st.state);
	console.log(st.undo(), upper(st.state), st.undo(), st.state.n, st.undo(), st.undo());
}
