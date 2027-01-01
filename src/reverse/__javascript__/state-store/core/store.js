const clone = (o) => JSON.parse(JSON.stringify(o));
function createStore(reducer, initial, ...middleware) {
	let state = clone(initial);
	const listeners = [];
	const api = {
		getState: () => state,
		subscribe(fn) {
			listeners.push(fn);
			return function () {
				const i = listeners.indexOf(fn);
				if (i >= 0) listeners.splice(i, 1);
			};
		},
		dispatch(action) {
			const prev = state;
			state = reducer(state, action);
			if (prev !== state) listeners.slice().forEach((l) => l(state, prev));
			return action;
		},
	};
	api.dispatch = middleware.reduceRight((next, m) => m(api)(next), api.dispatch);
	return api;
}
function combine(map) {
	const keys = Object.keys(map);
	return (state = {}, action) => {
		let changed = false;
		const out = {};
		for (const k of keys) {
			out[k] = map[k](state[k], action);
			if (out[k] !== state[k]) changed = true;
		}
		return changed ? out : state;
	};
}
module.exports = { createStore, combine };
