// reactive store with selectors, undo and proxies of state
type Listener<S> = (next: Readonly<S>, prev: Readonly<S>) => void;
type Reducer<S, A> = (s: S, a: A) => S;
interface Store<S, A> {
	getState(): S;
	dispatch(a: A): A;
	subscribe(l: Listener<S>): () => void;
}
type Middleware<S, A> = (store: Store<S, A>) => (next: (a: A) => A) => (a: A) => A;
function createStore<S, A>(
	reducer: Reducer<S, A>,
	init: S,
	...mws: Middleware<S, A>[]
): Store<S, A> {
	let state = init;
	const ls = new Set<Listener<S>>();
	const store: Store<S, A> = {
		getState: () => state,
		dispatch(a) {
			const prev = state;
			state = reducer(state, a);
			if (prev !== state) for (const l of [...ls]) l(state, prev);
			return a;
		},
		subscribe(l) {
			ls.add(l);
			return () => {
				ls.delete(l);
			};
		},
	};
	const base = store.dispatch.bind(store);
	store.dispatch = mws.map((m) => m(store)).reduceRight((next, m) => m(next), base);
	return store;
}
interface Todo {
	id: number;
	text: string;
	done: boolean;
	due?: string;
}
interface S {
	todos: Todo[];
	filter: 'all' | 'open';
	seq: number;
}
type A =
	| { type: 'add'; text: string; due?: string }
	| { type: 'toggle'; id: number }
	| { type: 'filter'; filter: S['filter'] }
	| { type: 'noop' };
const reducer: Reducer<S, A> = (s, a) => {
	switch (a.type) {
		case 'add': {
			const { text, due } = a;
			return {
				...s,
				seq: s.seq + 1,
				todos: [...s.todos, { id: s.seq, text, done: false, ...(due && { due }) }],
			};
		}
		case 'toggle':
			return { ...s, todos: s.todos.map((t) => (t.id === a.id ? { ...t, done: !t.done } : t)) };
		case 'filter':
			return { ...s, filter: a.filter };
		default:
			return s;
	}
};
const createSelector = <X, Y>(
	pick: (s: S) => X,
	calc: (x: X) => Y,
): ((s: S) => Y) & { runs: () => number } => {
	let last: X | undefined,
		out: Y,
		runs = 0;
	return Object.assign(
		(s: S) => {
			const x = pick(s);
			if (x !== last) {
				last = x;
				out = calc(x);
				runs++;
			}
			return out;
		},
		{ runs: () => runs },
	);
};
export function main(): void {
	const log: string[] = [];
	const logger: Middleware<S, A> = (st) => (next) => (a) => {
		log.push('>' + a.type);
		const r = next(a);
		log.push('<' + st.getState().todos.length);
		return r;
	};
	const guard: Middleware<S, A> = () => (next) => (a) =>
		a.type === 'add' && !a.text.trim() ? { type: 'noop' } : next(a);
	const st = createStore(reducer, { todos: [], filter: 'all', seq: 1 } as S, logger, guard);
	let changes = 0;
	const off = st.subscribe((n, p) => {
		changes += n.todos.length - p.todos.length;
	});
	const open = createSelector(
		(s) => s.todos,
		(ts) => ts.filter((t) => !t.done).map((t) => t.text),
	);
	st.dispatch({ type: 'add', text: 'milk', due: 'fri' });
	st.dispatch({ type: 'add', text: 'eggs' });
	console.log(st.dispatch({ type: 'add', text: ' ' }).type);
	console.log(open(st.getState()).join(), open(st.getState()).length, open.runs());
	st.dispatch({ type: 'filter', filter: 'open' });
	open(st.getState());
	console.log(open.runs());
	st.dispatch({ type: 'toggle', id: 1 });
	off();
	st.dispatch({ type: 'add', text: 'tea' });
	console.log(open(st.getState()).join(), open.runs(), changes, log.join(' '));
	const { todos, ...rest } = st.getState();
	console.log(
		JSON.stringify(todos),
		JSON.stringify(rest),
		todos.map((t) => t.due).join('|'),
		`${todos[1]!.due}`,
	);
}
