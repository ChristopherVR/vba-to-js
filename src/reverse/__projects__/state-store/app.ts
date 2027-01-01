import { store, type Middleware } from './store';
import { add, reducer, show, toggle, visible, type State } from './todos';
const trace: string[] = [];
const logger: Middleware<State> =
	({ get }) =>
	(next) =>
	(a) => {
		trace.push(`> ${a.type}`);
		next(a);
		trace.push(`< ${get().todos.length}`);
	};
const skipEmpty: Middleware<State> = () => (next) => (a) => {
	if (a.payload !== '') next(a);
};
export function main(): void {
	const s = store(reducer, logger, skipEmpty);
	let hits = 0;
	const off = s.subscribe(() => hits++);
	['milk', '', 'bread'].map((t) => add.make(t)).forEach(s.dispatch);
	const before = s.get();
	s.dispatch(toggle.make(2));
	s.dispatch(show.make('done'));
	console.log(visible(s.get()), hits, before.todos[1]?.done, before.filter);
	off();
	s.dispatch({ type: 'none', payload: 1 });
	s.dispatch(show.make('open'));
	console.log(
		visible(s.get()).map((t) => t.text),
		hits,
		trace.join(' '),
	);
}
