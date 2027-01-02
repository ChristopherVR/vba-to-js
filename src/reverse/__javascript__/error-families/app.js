'use strict';
// Classes that a function makes together, one below the other, in loops and with any number of
// arguments, and errors of which only some have a field.
function errorsOf(site) {
	class AppError extends Error {
		get where() {
			return site;
		}
	}
	class NotFound extends AppError {
		constructor(what) {
			super(`${what} not found in ${site}`);
			this.what = what;
		}
	}
	return { AppError, NotFound };
}

function zoo(log) {
	class Animal {
		constructor(name) {
			this.name = name;
		}
		speak() {
			log.push(`${this.name} ${this.sound()}`);
			return this;
		}
		sound() {
			return '?';
		}
	}
	class Dog extends Animal {
		sound() {
			return 'woof';
		}
	}
	class Puppy extends Dog {
		constructor(name, age) {
			super(name);
			this.age = age;
		}
		sound() {
			return super.sound() + '!'.repeat(this.age);
		}
	}
	return { Animal, Dog, Puppy };
}

const elements = {};
for (const tag of ['div', 'p']) {
	elements[tag] = class Element {
		constructor(attrs, ...kids) {
			this.attrs = attrs;
			this.kids = kids;
		}
		html() {
			const attrs = Object.entries(this.attrs ?? {}).map(([k, v]) => ` ${k}="${v}"`);
			const kids = this.kids.map((kid) => (typeof kid === 'string' ? kid : kid.html()));
			return `<${tag}${attrs.join('')}>${kids.join('')}</${tag}>`;
		}
	};
}

class Form {
	constructor(data) {
		Object.assign(this, data);
		this.touched = [];
	}
	set(key, value) {
		this[key] = value;
		this.touched.push(key);
		return this;
	}
}

exports.main = function main() {
	const shop = errorsOf('shop');
	const blog = errorsOf('blog');
	for (const made of [
		new shop.NotFound('cart'),
		new shop.AppError('bad'),
		new blog.NotFound('post'),
		new Error('own'),
	]) {
		try {
			throw made;
		} catch (e) {
			console.log(
				e.message,
				e.where,
				e.what,
				e instanceof shop.AppError,
				e instanceof shop.NotFound,
			);
		}
	}

	const log = [];
	const { Animal, Dog, Puppy } = zoo(log);
	for (const x of [new Animal('a'), new Dog('d'), new Puppy('p', 2)]) x.speak();
	console.log(
		log,
		new Puppy('q', 1) instanceof Dog,
		new Dog('x') instanceof Puppy,
		new Puppy('z', 3),
	);

	const kids = ['x', 'y'];
	console.log(new elements.div({ id: 1 }, new elements.p(null, 'a', 'b'), 'c').html());
	console.log(new elements.p({}, ...kids, 'z').html(), new elements.div() instanceof elements.p);

	const form = new Form({ name: 'x', n: 1 }).set('n', 2).set('z', null);
	console.log(form, form.name, form.z, Object.keys(form));
};
