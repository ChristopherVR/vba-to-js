export interface Todo {
	readonly id: number;
	readonly text: string;
	readonly done: boolean;
}
export type Filter = 'all' | 'open' | 'done';
export interface State {
	readonly todos: readonly Todo[];
	readonly filter: Filter;
	readonly nextId: number;
}
export type Action =
	| ReturnType<typeof add>
	| ReturnType<typeof toggle>
	| ReturnType<typeof setFilter>
	| { type: 'rename'; id: number; text: string };
export const initial: State = { todos: [], filter: 'all', nextId: 1 };
export const add = (text: string) => ({ type: 'add', text }) as const;
export const toggle = (id: number) => ({ type: 'toggle', id }) as const;
export const setFilter = (filter: Filter) => ({ type: 'filter', filter }) as const;
const patch = (s: State, id: number, f: (t: Todo) => Partial<Todo>): State =>
	s.todos.some((t) => t.id === id)
		? { ...s, todos: s.todos.map((t) => (t.id === id ? { ...t, ...f(t) } : t)) }
		: s;
export default function reducer(s: State, a: Action): State {
	switch (a.type) {
		case 'add':
			return {
				...s,
				todos: [...s.todos, { id: s.nextId, text: a.text, done: false }],
				nextId: s.nextId + 1,
			};
		case 'toggle':
			return patch(s, a.id, (t) => ({ done: !t.done }));
		case 'rename':
			return patch(s, a.id, () => ({ text: a.text }));
		case 'filter':
			return s.filter === a.filter ? s : { ...s, filter: a.filter };
		default:
			return s;
	}
}
export const visible = ({ todos, filter }: State) =>
	todos.filter((t) => filter === 'all' || t.done === (filter === 'done'));
