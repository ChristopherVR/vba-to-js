const people = [
	{ name: 'Al', age: 30, tags: ['x'] },
	{ name: 'Bo', age: 25 },
];

exports.show = function () {
	const names = people.map(({ name }) => name);
	const [first, ...rest] = people;
	const { age = 0, tags: [t] = ['none'] } = people[1];
	console.log(names, first.name, rest.length, age, t);
	console.log(people.map((p) => ({ ...p, tags: [...(p.tags ?? []), 'new'] })));
};
