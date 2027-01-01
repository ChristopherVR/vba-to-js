export type Action =
	| { type: 'add'; title: string }
	| { type: 'toggle'; id: number }
	| { type: 'remove'; id: number }
	| { type: 'filter'; by: Filter };
export type Filter = 'all' | 'open' | 'done';
export interface Todo {
	readonly id: number;
	title: string;
	done: boolean;
}
export interface State {
	todos: readonly Todo[];
	filter: Filter;
	nextId: number;
}
export const initial: State = Object.freeze({ todos: [], filter: 'all', nextId: 1 });
export function reduce(s: State = initial, a: Action): State {
	switch (a.type) {
		case 'add':
			return {
				...s,
				todos: [...s.todos, { id: s.nextId, title: a.title.trim(), done: false }],
				nextId: s.nextId + 1,
			};
		case 'toggle':
			return { ...s, todos: s.todos.map((t) => (t.id === a.id ? { ...t, done: !t.done } : t)) };
		case 'remove': {
			const todos = s.todos.filter((t) => t.id !== a.id);
			return todos.length === s.todos.length ? s : { ...s, todos };
		}
		case 'filter':
			return { ...s, filter: a.by };
		default: {
			const never: never = a;
			throw new Error(`unknown ${JSON.stringify(never)}`);
		}
	}
}
export function createStore<S, A>(reducer: (s: S | undefined, a: A) => S, start: S) {
	let state = start;
	const subs: Array<(s: S, prev: S) => void> = [];
	return {
		get state() {
			return state;
		},
		dispatch(a: A) {
			const prev = state;
			state = reducer(state, a);
			if (prev !== state) subs.forEach((f) => f(state, prev));
			return a;
		},
		subscribe(f: (s: S, prev: S) => void) {
			subs.push(f);
			return () => {
				const i = subs.indexOf(f);
				if (i >= 0) subs.splice(i, 1);
			};
		},
	};
}
export const visible = ({ todos, filter }: State): Todo[] =>
	todos.filter((t) => filter === 'all' || t.done === (filter === 'done'));
