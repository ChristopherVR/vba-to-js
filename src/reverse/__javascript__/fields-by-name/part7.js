class Model {
	constructor(attrs) {
		this.attrs = attrs;
		this.changed = [];
		for (const k of Object.keys(attrs)) this[k] = attrs[k];
	}
	set(k, v) {
		if (this[k] !== v) {
			this[k] = v;
			this.changed.push(k);
		}
		return this;
	}
	get(k) {
		return this[k];
	}
}
class User extends Model {
	constructor(a) {
		super(a);
		this.name = this.name || 'none';
		this.age = a.age;
	}
}
exports.show = function () {
	const u = new User({ name: 'x', age: 3 });
	u.set('age', 4).set('name', 'x');
	console.log(u.get('age'), u.changed, u.name);
};
