import { combine, createStore, type Middleware } from './store';
type Action = { type: 'inc'; by?: number } | { type: 'name'; value: string } | { type: 'noop' };
interface State {
	count: number;
	name: string;
}
const log: string[] = [];
const logger: Middleware<State, Action> =
	({ getState }) =>
	(next) =>
	(a) => {
		log.push(`${a.type}:${getState().count}`);
		next(a);
		log.push(`=${getState().count}`);
	};
const reducer = combine<State, Action>({
	count: (s, a) => (a.type === 'inc' ? s + (a.by ?? 1) : s),
	name: (s, a) => (a.type === 'name' ? a.value : s),
});
export function main(): void {
	const st = createStore<State, Action>(reducer, { count: 0, name: 'x' }, logger);
	const seen: string[] = [];
	const off = st.subscribe((n, p) => seen.push(`${p.count}->${n.count} ${n.name}`));
	st.dispatch({ type: 'inc' });
	st.dispatch({ type: 'inc', by: 4 });
	st.dispatch({ type: 'noop' });
	st.dispatch({ type: 'name', value: 'y' });
	console.log(off(), off());
	st.dispatch({ type: 'inc' });
	console.log(seen, st.getState(), log.join(' '));
}
