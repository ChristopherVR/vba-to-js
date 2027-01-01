const { createStore, combine } = require('./core/store');
const reducers = require('./core/reducers');
const visible = ({ todos, filter }) =>
	todos.filter((t) => filter === 'all' || (filter === 'done') === t.done);
exports.main = () => {
	const log = [];
	const logger = (api) => (next) => (action) => {
		log.push(action.type);
		const r = next(action);
		log.push(api.getState().todos.length);
		return r;
	};
	const store = createStore(
		combine(reducers),
		{ todos: [{ id: 1, text: 'start', done: true }], filter: 'all' },
		logger,
	);
	let calls = 0;
	const stop = store.subscribe((s, p) => {
		calls++;
		if (s.filter !== p.filter) console.log('filter', p.filter, '->', s.filter);
	});
	store.dispatch({ type: 'add', text: 'write' });
	store.dispatch({ type: 'add', text: 'test' });
	store.dispatch({ type: 'toggle', id: 2 });
	store.dispatch({ type: 'nothing' });
	store.dispatch({ type: 'filter', value: 'done' });
	console.log(
		visible(store.getState()).map((t) => t.text),
		calls,
	);
	stop();
	store.dispatch({ type: 'clear' });
	console.log(calls, JSON.stringify(store.getState()), log.join(' '));
};
