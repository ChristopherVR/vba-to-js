const { Schema, types } = require('./schema');
const { table, csv } = require('./format');
const user = new Schema({
	name: types.string().min(2),
	age: types.number().min(0).max(120).optional(),
	tags: types.list(types.string()),
});
exports.main = () => {
	const rows = [
		{ name: 'Ann', age: 31, tags: ['a', 'b'] },
		{ name: 'B', age: 200, tags: 'x' },
		{ name: 'Cy', tags: [1, 'z'], extra: true },
		null,
	];
	for (const r of rows) {
		const { ok, errors } = user.check(r);
		console.log(ok, errors);
	}
	const good = rows.filter((r) => user.check(r).ok);
	console.log(table(good.concat({ name: 'Dee', age: 7, tags: [] }), ['name', 'age']));
	console.log(csv('id,"full, name",n\n1,"O""Neil, P",3\n2,Plain,'));
};
