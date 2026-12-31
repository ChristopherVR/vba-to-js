// A store with a reducer, middleware given as rest arguments, and listeners.
type Action =
	| { type: 'add'; text: string }
	| { type: 'toggle'; id: number }
	| { type: 'filter'; by: Filter }
	| { type: 'clear' };
type Filter = 'all' | 'open' | 'done';
interface Todo {
	readonly id: number;
	text: string;
	done: boolean;
	tags?: readonly string[];
}
interface State {
	todos: readonly Todo[];
	filter: Filter;
	nextId: number;
}
type Reducer<S, A> = (state: S, action: A) => S;
type Middleware<S, A> = (store: Store<S, A>) => (next: (a: A) => void) => (a: A) => void;
class Store<S, A> {
	private listeners = new Set<(s: S) => void>();
	private chain: (a: A) => void;
	constructor(
		private state: S,
		private readonly reducer: Reducer<S, A>,
		...middleware: Middleware<S, A>[]
	) {
		this.chain = middleware.reduceRight<(a: A) => void>(
			(next, m) => m(this)(next),
			(a) => {
				this.state = this.reducer(this.state, a);
				for (const l of this.listeners) l(this.state);
			},
		);
	}
	dispatch(a: A): void {
		this.chain(a);
	}
	getState(): S {
		return this.state;
	}
	subscribe(l: (s: S) => void): () => void {
		this.listeners.add(l);
		return () => {
			this.listeners.delete(l);
		};
	}
}
const initial: State = { todos: [], filter: 'all', nextId: 1 };
const reducer: Reducer<State, Action> = (state, action) => {
	switch (action.type) {
		case 'add':
			return {
				...state,
				todos: [...state.todos, { id: state.nextId, text: action.text.trim(), done: false }],
				nextId: state.nextId + 1,
			};
		case 'toggle':
			return {
				...state,
				todos: state.todos.map((t) => (t.id === action.id ? { ...t, done: !t.done } : t)),
			};
		case 'filter':
			return { ...state, filter: action.by };
		case 'clear':
			return { ...state, todos: state.todos.filter((t) => !t.done) };
	}
};
const visible = ({ todos, filter }: State): Todo[] =>
	todos.filter((t) => filter === 'all' || (filter === 'done') === t.done);
const log: string[] = [];
const logger: Middleware<State, Action> = (store) => (next) => (a) => {
	const before = store.getState().todos.length;
	next(a);
	log.push(`${a.type}:${before}->${store.getState().todos.length}`);
};
const noEmpty: Middleware<State, Action> = () => (next) => (a) => {
	if (a.type === 'add' && !a.text.trim()) return;
	next(a);
};
export function main(): void {
	const store = new Store<State, Action>(initial, reducer, logger, noEmpty);
	let calls = 0;
	const off = store.subscribe((s) => {
		calls += s.todos.length;
	});
	store.dispatch({ type: 'add', text: ' milk ' });
	store.dispatch({ type: 'add', text: '  ' });
	store.dispatch({ type: 'add', text: 'eggs' });
	store.dispatch({ type: 'toggle', id: 1 });
	off();
	store.dispatch({ type: 'filter', by: 'open' });
	console.log(
		calls,
		visible(store.getState()).map((t) => t.text),
		initial.todos.length,
	);
	store.dispatch({ type: 'clear' });
	store.dispatch({ type: 'filter', by: 'all' });
	console.log(JSON.stringify(store.getState()));
	console.log(log.join(' '));
}
