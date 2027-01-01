import { createStore, type Reducer } from './store';
import type { Todo, Filter } from './todo';
import reducer, { initial, visible, add, toggle, setFilter } from './todo';
const logged: string[] = [];
const logging: <S, A extends { type: string }>(r: Reducer<S, A>) => Reducer<S, A> =
	(r) => (s, a) => {
		const n = r(s, a);
		logged.push(`${a.type}${n === s ? '=' : '!'}`);
		return n;
	};
export function main(): void {
	const store = createStore(logging(reducer), initial);
	let renders = 0;
	const stop = store.subscribe(() => {
		renders++;
	});
	store.dispatch(add('milk'));
	store.dispatch(add('bread'));
	store.dispatch(toggle(1));
	store.dispatch(toggle(99));
	store.dispatch({ type: 'rename', id: 2, text: 'rye bread' });
	const show = (f: Filter) => {
		store.dispatch(setFilter(f));
		return visible(store.getState())
			.map((t: Todo) => `${t.done ? 'x' : ' '}${t.text}`)
			.join(',');
	};
	console.log(show('all'), '|', show('open'), '|', show('done'));
	stop();
	store.dispatch(add('eggs'));
	console.log(renders, logged.join(' '));
	console.log(store.getState());
	console.log(
		store.select((s) => s.todos.length),
		initial.todos.length,
	);
}
