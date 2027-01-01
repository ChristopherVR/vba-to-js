import { createStore, initial, reduce, visible, type Action, type State } from './store';
export function main(): void {
	const s = createStore<State, Action>(reduce, initial);
	let changes = 0;
	const stop = s.subscribe((n, p) => {
		changes++;
		console.log(`${p.todos.length}->${n.todos.length}`, n.filter);
	});
	const script: Action[] = [
		{ type: 'add', title: ' milk ' },
		{ type: 'add', title: 'eggs' },
		{ type: 'toggle', id: 2 },
		{ type: 'remove', id: 99 },
		{ type: 'filter', by: 'done' },
	];
	for (const a of script) s.dispatch(a);
	console.log(visible(s.state), changes);
	stop();
	s.dispatch({ type: 'remove', id: 2 });
	console.log(visible(s.state).length, changes, s.state.todos[0], initial.todos.length);
	try {
		s.dispatch({ type: 'zap' } as never);
	} catch (e) {
		console.log((e as Error).message);
	}
}
