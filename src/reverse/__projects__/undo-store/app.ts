// A tiny reactive store with selectors, middleware and undo.
type Listener<S> = (next: S, prev: S) => void;
type Reducer<S, A> = (state: S, action: A) => S;
interface Item {
	id: number;
	title: string;
	done: boolean;
	tags: string[];
}
interface State {
	items: Item[];
	filter: 'all' | 'open' | 'done';
	nextId: number;
}
type Action =
	| { type: 'add'; title: string; tags?: string[] }
	| { type: 'toggle'; id: number }
	| { type: 'filter'; to: State['filter'] }
	| { type: 'tag'; id: number; tag: string }
	| { type: 'clear' };
const initial: State = { items: [], filter: 'all', nextId: 1 };
const reducer: Reducer<State, Action> = (state = initial, action) => {
	switch (action.type) {
		case 'add':
			return {
				...state,
				nextId: state.nextId + 1,
				items: [
					...state.items,
					{ id: state.nextId, title: action.title, done: false, tags: action.tags ?? [] },
				],
			};
		case 'toggle':
			return {
				...state,
				items: state.items.map((i) => (i.id === action.id ? { ...i, done: !i.done } : i)),
			};
		case 'filter':
			return { ...state, filter: action.to };
		case 'tag':
			return {
				...state,
				items: state.items.map((i) =>
					i.id === action.id ? { ...i, tags: [...i.tags, action.tag] } : i,
				),
			};
		case 'clear':
			return { ...state, items: state.items.filter(({ done }) => !done) };
	}
};
class Store<S, A extends { type: string }> {
	private past: S[] = [];
	private listeners = new Set<Listener<S>>();
	constructor(
		private state: S,
		private readonly reduce: Reducer<S, A>,
		private readonly limit = 3,
	) {}
	get current(): S {
		return this.state;
	}
	dispatch(...actions: A[]): this {
		for (const a of actions) {
			const prev = this.state;
			const next = this.reduce(prev, a);
			if (next === prev) continue;
			this.past.push(prev);
			if (this.past.length > this.limit) this.past.shift();
			this.state = next;
			this.listeners.forEach((l) => l(next, prev));
		}
		return this;
	}
	undo(): boolean {
		const last = this.past.pop();
		if (last === undefined) return false;
		this.state = last;
		return true;
	}
	subscribe(l: Listener<S>): () => void {
		this.listeners.add(l);
		return () => this.listeners.delete(l);
	}
}
const select = <R>(...[pick, equal = Object.is]: [(s: State) => R, ((a: R, b: R) => boolean)?]) => {
	let last: R | undefined;
	return (s: State): [R, boolean] => {
		const now = pick(s);
		const changed = last === undefined || !equal(last, now);
		last = now;
		return [now, changed];
	};
};
export function main(): void {
	const store = new Store<State, Action>(initial, reducer);
	const seen: string[] = [];
	const off = store.subscribe((n, p) => seen.push(`${p.items.length}>${n.items.length}`));
	const open = select((s) => s.items.filter((i) => !i.done).length);
	store.dispatch({ type: 'add', title: 'write' }, { type: 'add', title: 'test', tags: ['x'] });
	console.log(open(store.current), open(store.current));
	store.dispatch({ type: 'toggle', id: 1 }, { type: 'tag', id: 2, tag: 'y' });
	console.log(open(store.current), store.current.items);
	off();
	store.dispatch({ type: 'clear' }, { type: 'filter', to: 'done' });
	console.log(seen, store.current);
	while (store.undo())
		console.log(
			store.current.items.map((i) => `${i.id}${i.done ? '+' : '-'}${i.tags.join('')}`),
			store.current.filter,
		);
	console.log(initial);
}
