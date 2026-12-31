// A typed emitter, a store with reducers, and selectors that remember an array.
type Listener<T> = (x: T) => void;
class Emitter<M extends Record<string, unknown>> {
	private readonly all: { [K in keyof M]?: Listener<M[K]>[] } = {};
	on<K extends keyof M>(k: K, f: Listener<M[K]>): () => void {
		(this.all[k] ??= []).push(f);
		return () => {
			this.all[k] = this.all[k]!.filter((g) => g !== f);
		};
	}
	emit<K extends keyof M>(k: K, x: M[K]): number {
		const fs = this.all[k] ?? [];
		fs.forEach((f) => f(x));
		return fs.length;
	}
}
type Action = { type: 'add'; text: string } | { type: 'toggle'; id: number } | { type: 'clear' };
interface Todo {
	id: number;
	text: string;
	done: boolean;
}
interface State {
	todos: readonly Todo[];
	next: number;
}
const initial: State = { todos: [], next: 1 };
function reducer(s: State = initial, a: Action): State {
	switch (a.type) {
		case 'add':
			return {
				...s,
				todos: [...s.todos, { id: s.next, text: a.text, done: false }],
				next: s.next + 1,
			};
		case 'toggle':
			return { ...s, todos: s.todos.map((t) => (t.id === a.id ? { ...t, done: !t.done } : t)) };
		case 'clear':
			return { ...s, todos: s.todos.filter((t) => !t.done) };
		default: {
			const never: never = a;
			return never;
		}
	}
}
class Store<S, A> {
	private readonly bus = new Emitter<{ change: S; error: Error }>();
	constructor(
		private state: S,
		private readonly reduce: (s: S, a: A) => S,
	) {}
	get current(): S {
		return this.state;
	}
	dispatch(a: A): void {
		const before = this.state;
		this.state = this.reduce(this.state, a);
		if (before !== this.state) this.bus.emit('change', this.state);
	}
	subscribe(f: Listener<S>) {
		return this.bus.on('change', f);
	}
}
const select = <S, A, R>(a: (s: S) => A, f: (a: A) => R) => {
	let last: A | undefined;
	let r: R;
	let runs = 0;
	return {
		get: (s: S): R => {
			const x = a(s);
			if (x !== last || runs === 0) {
				last = x;
				r = f(x);
				runs++;
			}
			return r;
		},
		runs: () => runs,
	};
};
export function main(): void {
	defaults();
	const st = new Store<State, Action>(initial, reducer);
	const seen: number[] = [];
	const off = st.subscribe((s) => seen.push(s.todos.length));
	st.dispatch({ type: 'add', text: 'one' });
	st.dispatch({ type: 'add', text: 'two' });
	st.dispatch({ type: 'toggle', id: 1 });
	const open = select(
		(s: State) => s.todos,
		(ts) => ts.filter((t) => !t.done).map((t) => t.text),
	);
	console.log(open.get(st.current), open.get(st.current), open.runs(), st.current.todos[0]);
	st.dispatch({ type: 'clear' });
	off();
	st.dispatch({ type: 'add', text: 'three' });
	console.log(
		open.get(st.current),
		open.runs(),
		seen,
		initial.todos.length,
		JSON.stringify(st.current),
	);
}

class Range {
	constructor(
		public from = 1,
		public to: number,
		public steps: number[] = [1],
	) {}
	span(by: number = 2, more: number): number {
		return (this.to - this.from) * by + more;
	}
}
const same = <T>(x: T, y: T): boolean => x === y;
export function defaults(): void {
	const r = new Range(undefined, 9);
	const q = new Range(3, 5, [2, 3]);
	console.log(r, q, r.span(undefined, 4), q.span(5, 5));
	const f = (a = 'x', { k }: { k: number }, [z]: number[]) => a + k + z;
	console.log(f(undefined, { k: 1 }, [9]), f('y', { k: 2 }, [8]));
	const a = [1];
	const b = a;
	console.log(same(a, b), same(a, [1]), same(1, 1));
}
