'use strict';
const Parser = require('./lib/parser');
const db = {
	people: [
		{ id: 1, name: 'Ann', age: 31, city: 'Oslo' },
		{ id: 2, name: 'Bob', age: 25, city: 'Rome' },
		{ id: 3, name: "O'Neil", age: 42, city: 'Oslo' },
		{ id: 4, name: 'Dee', age: 25, city: 'Bonn' },
	],
};
const ops = {
	'=': (a, b) => a === b,
	'<>': (a, b) => a !== b,
	'<': (a, b) => a < b,
	'>': (a, b) => a > b,
	'<=': (a, b) => a <= b,
	'>=': (a, b) => a >= b,
	and: (a, b) => a && b,
	or: (a, b) => a || b,
};
const evaluate = (e, row) =>
	'value' in e
		? e.value
		: 'name' in e
			? row[e.name]
			: ops[e.op](evaluate(e.left, row), evaluate(e.right, row));
function query(sql) {
	const q = new Parser(sql).parse();
	const rows = db[q.table];
	if (!rows) throw new Error('No table ' + q.table);
	const found = rows.filter((r) => !q.where || evaluate(q.where, r));
	found.sort((a, b) => {
		for (const { name, desc } of q.order) {
			if (a[name] !== b[name]) return (a[name] < b[name] ? -1 : 1) * (desc ? -1 : 1);
		}
		return 0;
	});
	return found
		.slice(0, q.limit)
		.map((r) =>
			q.columns.includes('*') ? r : Object.fromEntries(q.columns.map((c) => [c, r[c]])),
		);
}
exports.main = function () {
	console.log(
		query(
			"SELECT name, age FROM people WHERE age >= 25 AND (city = 'Oslo' OR city = 'Bonn') ORDER BY age DESC, name",
		),
	);
	console.log(query("select id from people where name = 'O''Neil'"));
	console.log(query('select * from people order by age, name desc limit 2'));
	for (const bad of [
		'select from people',
		'select id from nope',
		'select id from people where age',
		'select id from people 5',
	]) {
		try {
			query(bad);
		} catch (e) {
			console.log(e.name + ': ' + e.message);
		}
	}
};
