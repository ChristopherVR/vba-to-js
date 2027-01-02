// Fields and locals of one name: VBA has one scope for a whole procedure, where JavaScript has a block.
class Roster {
	#count = 1;

	constructor() {
		this.name = 'x';
		this.item = 'z';
		this.total = 0;
		this.key = 'k';
		this.i = 5;
		this.list = [1, 2];
		this.ages = new Map([
			['k', 1],
			['z', 2],
		]);
	}

	before(list) {
		const title = this.name + '!';
		return title + list.map((name) => name + this.name).join();
	}

	after(list) {
		const marked = list.map((name) => name + '!');
		return this.name + marked.join();
	}

	same(list) {
		return list.filter((name) => name === this.name).length;
	}

	pairs() {
		if (!this.key) return '';
		let s = '';
		this.ages.forEach((age, key) => {
			s += key + age;
		});
		for (const [key, age] of this.ages) s += key + age;
		return s + this.key;
	}

	loops() {
		let s = this.i;
		for (let i = 0; i < this.list.length; i++) s += this.list[i] * this.i;
		this.list.forEach((list, i) => {
			s += list * i;
			this.i += 1;
		});
		return s + this.i;
	}

	add(items) {
		items.forEach((item) => {
			this.total += item;
		});
		const { total } = this;
		return total + this.item + this.total;
	}

	hidden(list) {
		const start = this.#count + this.i;
		return start + list.reduce((count, i) => count + i, 0) + this.#count * this.i;
	}
}

// A method and its parameter of one name, some of them words that VBA keeps for itself.
class Steps {
	total(total) {
		return total + 1;
	}

	on(on, x = 2) {
		return on + x;
	}

	next(next) {
		return next ? 'next' : 'none';
	}

	left(left) {
		return left * 2;
	}

	end(list) {
		for (const end of list) if (end > 1) return end;
		return 0;
	}
}

function go(go) {
	return go * 2;
}

// A parameter, a variable inside that hides it, and the field of that name.
class Robot {
	x = 0;
	y = 0;
	#dir = 0;

	go(x) {
		for (const c of x) {
			if (c === 'R') this.#dir = (this.#dir + 1) % 2;
			else {
				const [x, y] = [
					[0, 1],
					[1, 0],
				][this.#dir];
				this.x += x;
				this.y += y;
			}
		}
		return this.x + ',' + this.y;
	}
}

exports.main = function () {
	console.log(new Robot().go('FFRF'));
	const r = new Roster();
	console.log(r.before(['p', 'q']), r.after(['a', 'b']), r.same(['x', 'y', 'x']));
	console.log(r.pairs(), r.loops(), r.add([1, 2]), r.hidden([3, 4]));
	const s = new Steps();
	console.log(s.total(1), s.on(3), s.on(3, 4), s.next(s), s.next(null), s.left(4), s.end([1, 2]), go(4));
};
