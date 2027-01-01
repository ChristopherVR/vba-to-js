// A tiny state store: reducers, selectors with memory, middleware, subscriptions and time travel.
type Todo = { readonly id: number; readonly text: string; readonly done: boolean };
type State = {
	readonly todos: readonly Todo[];
	readonly filter: 'all' | 'open' | 'done';
	readonly next: number;
};
type Action =
	| { type: 'add'; text: string }
	| { type: 'toggle'; id: number }
	| { type: 'filter'; to: State['filter'] }
	| { type: 'clear' };
const initial: State = { todos: [], filter: 'all', next: 1 };
function reducer(s: State = initial, a: Action): State {
	switch (a.type) {
		case 'add':
			return {
				...s,
				next: s.next + 1,
				todos: [...s.todos, { id: s.next, text: a.text, done: false }],
			};
		case 'toggle':
			return { ...s, todos: s.todos.map((t) => (t.id === a.id ? { ...t, done: !t.done } : t)) };
		case 'filter':
			return s.filter === a.to ? s : { ...s, filter: a.to };
		case 'clear':
			return { ...s, todos: s.todos.filter((t) => !t.done) };
	}
}
type Middleware<S, A> = (api: { get(): S }) => (next: (a: A) => void) => (a: A) => void;
class Store<S, A extends { type: string }> {
	private past: S[] = [];
	private future: S[] = [];
	private subs = new Set<(s: S, prev: S) => void>();
	readonly dispatch: (a: A) => void;
	constructor(
		private readonly reduce: (s: S | undefined, a: A) => S,
		private state: S,
		...mw: Middleware<S, A>[]
	) {
		const base = (a: A): void => this.commit(this.reduce(this.state, a));
		this.dispatch = mw
			.map((m) => m({ get: () => this.state }))
			.reduceRight((next, m) => m(next), base);
	}
	private commit(next: S): void {
		if (next === this.state) return;
		this.past.push(this.state);
		this.future.length = 0;
		this.move(next);
	}
	private move(next: S): void {
		const prev = this.state;
		this.state = next;
		this.subs.forEach((f) => f(next, prev));
	}
	get(): S {
		return this.state;
	}
	subscribe(f: (s: S, prev: S) => void): () => boolean {
		this.subs.add(f);
		return () => this.subs.delete(f);
	}
	undo(): boolean {
		const s = this.past.pop();
		if (s === undefined) return false;
		this.future.push(this.state);
		this.move(s);
		return true;
	}
	redo(): boolean {
		const s = this.future.pop();
		if (!s) return false;
		this.past.push(this.state);
		this.move(s);
		return true;
	}
}
const select = <S, R, O>(pick: (s: S) => R, make: (r: R) => O) => {
	let last: { in: R; out: O } | null = null;
	let runs = 0;
	return {
		get: (s: S): O => {
			const r = pick(s);
			if (!last || last.in !== r) {
				runs++;
				last = { in: r, out: make(r) };
			}
			return last.out;
		},
		runs: () => runs,
	};
};
export function main(): void {
	const log: string[] = [];
	const logger: Middleware<State, Action> =
		({ get }) =>
		(next) =>
		(a) => {
			const before = get().todos.length;
			next(a);
			log.push(`${a.type}:${before}->${get().todos.length}`);
		};
	const guard: Middleware<State, Action> = () => (next) => (a) => {
		if (a.type === 'add' && !a.text.trim()) {
			log.push('blocked');
			return;
		}
		next(a);
	};
	const s = new Store<State, Action>(reducer, initial, logger, guard);
	let calls = 0;
	const off = s.subscribe((n, p) => {
		calls++;
		if (n.filter !== p.filter) log.push(`filter ${p.filter}>${n.filter}`);
	});
	const open = select(
		(x: State) => x.todos,
		(ts) => ts.filter((t) => !t.done).map((t) => t.text),
	);
	for (const text of ['milk', ' ', 'eggs', 'tea']) s.dispatch({ type: 'add', text });
	s.dispatch({ type: 'toggle', id: 2 });
	console.log(open.get(s.get()), open.get(s.get()), open.runs());
	s.dispatch({ type: 'filter', to: 'all' });
	s.dispatch({ type: 'filter', to: 'open' });
	console.log(open.get(s.get()).length, open.runs());
	s.dispatch({ type: 'clear' });
	console.log(
		s.get().todos.map((t) => `${t.id}${t.done ? '*' : ''}`),
		s.undo(),
		s.get().todos.length,
		s.undo(),
		s.get().filter,
		s.redo(),
		s.redo(),
		s.redo(),
		s.get(),
	);
	console.log(off(), off(), calls);
	s.dispatch({ type: 'add', text: 'last' });
	console.log(calls, s.redo(), initial.todos.length);
	console.log(log.join(' '));
}
