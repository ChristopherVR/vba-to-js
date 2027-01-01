exports.todos = (state = [], a) => {
	switch (a.type) {
		case 'add':
			return state.concat({ id: state.length + 1, text: a.text, done: false });
		case 'toggle':
			return state.map((t) => (t.id === a.id ? { ...t, done: !t.done } : t));
		case 'clear':
			return state.filter((t) => !t.done);
		default:
			return state;
	}
};
exports.filter = (state = 'all', a) => (a.type === 'filter' ? a.value : state);
