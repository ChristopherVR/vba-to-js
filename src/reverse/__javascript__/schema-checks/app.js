const typeOf = (v) =>
	v === null ? 'null' : Array.isArray(v) ? 'array' : v instanceof Date ? 'date' : typeof v;
const rules = {
	string: (v) => typeOf(v) === 'string',
	number: (v) => typeOf(v) === 'number' && !Number.isNaN(v),
	array: (v, { of }) => typeOf(v) === 'array' && v.every((x) => check(of, x).length === 0),
	object: (v, { fields }) => typeOf(v) === 'object',
};
function check(schema, value, path = '$') {
	if (value === undefined) return schema.optional ? [] : [`${path} is missing`];
	if (!rules[schema.type](value, schema)) return [`${path} is no ${schema.type}`];
	const errors = [];
	if (schema.type === 'object')
		for (const [k, s] of Object.entries(schema.fields))
			errors.push(...check(s, value[k], `${path}.${k}`));
	if (schema.type === 'array')
		value.forEach((v, i) => errors.push(...check(schema.of, v, `${path}[${i}]`)));
	if (schema.min !== undefined && (value.length ?? value) < schema.min)
		errors.push(`${path} < ${schema.min}`);
	return errors;
}
const t = {
	str: (o) => ({ type: 'string', ...o }),
	num: (o) => ({ type: 'number', ...o }),
	arr: (of, o) => ({ type: 'array', of, ...o }),
	obj: (fields, o) => ({ type: 'object', fields, ...o }),
};
const user = t.obj({
	name: t.str({ min: 2 }),
	age: t.num({ optional: true, min: 18 }),
	tags: t.arr(t.str(), { min: 1 }),
	home: t.obj({ zip: t.str() }, { optional: true }),
});
exports.main = () => {
	for (const u of [
		{ name: 'Ann', tags: ['a'] },
		{ name: 'B', age: 7, tags: [] },
		{ name: 5, tags: ['a', 3] },
		{ tags: null, home: { zip: 1 } },
		7,
	])
		console.log(check(user, u));
	console.log(JSON.stringify(user.fields.tags), typeOf(new Date()), typeOf(null));
};
