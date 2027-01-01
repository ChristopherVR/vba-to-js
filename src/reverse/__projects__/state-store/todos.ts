import { combine, creator, type Action } from './store';
export interface Todo {
	id: number;
	text: string;
	done: boolean;
}
export type Filter = 'all' | 'open' | 'done';
export const add = creator<'add', string>('add'),
	toggle = creator<'toggle', number>('toggle'),
	show = creator<'show', Filter>('show');
let nextId = 1;
const todos = (state: Todo[] = [], a: Action): Todo[] =>
	add.match(a)
		? [...state, { id: nextId++, text: a.payload, done: false }]
		: toggle.match(a)
			? state.map((t) => (t.id === a.payload ? { ...t, done: !t.done } : t))
			: state;
const filter = (state: Filter = 'all', a: Action): Filter => (show.match(a) ? a.payload : state);
export type State = { todos: Todo[]; filter: Filter };
export const reducer = combine<State>({ todos, filter });
export const visible = ({ todos, filter }: State) =>
	todos.filter((t) => filter === 'all' || t.done === (filter === 'done'));
