// A machine whose instructions are functions in a table, each called on the machine.
class Machine {
	constructor(code) {
		this.code = code;
		this.stack = [];
		this.at = 0;
		this.vars = {};
		this.out = [];
	}
	static steps = {
		push(value) {
			this.stack.push(value);
		},
		add() {
			this.stack.push(this.stack.pop() + this.stack.pop());
		},
		sub() {
			const last = this.stack.pop();
			this.stack.push(this.stack.pop() - last);
		},
		store(name) {
			this.vars[name] = this.stack.pop();
		},
		load(name) {
			this.stack.push(this.vars[name]);
		},
		print() {
			this.out.push(this.stack.pop());
		},
		jump(to) {
			if (this.stack.pop()) this.at = to;
		},
	};
	run() {
		while (this.at < this.code.length) {
			const [name, value] = this.code[this.at++];
			const step = Machine.steps[name];
			if (!step) throw new Error(`no step ${name} at ${this.at - 1}`);
			step.call(this, value);
		}
		return this.out.join();
	}
}

const checks = {
	min(n) {
		return this.value >= n;
	},
	max: function (n) {
		return this.value <= n;
	},
};

exports.main = function () {
	const count = [['push', 3], ['store', 'n'], ['load', 'n'], ['print'], ['load', 'n'], ['push', 1]];
	console.log(new Machine([...count, ['sub'], ['store', 'n'], ['load', 'n'], ['jump', 2]]).run());
	try {
		new Machine([['push', 1], ['nope']]).run();
	} catch (err) {
		console.log(err.message);
	}
	const passes = (value, rules) =>
		Object.keys(rules).every((name) => checks[name].call({ value }, rules[name]));
	console.log(passes(5, { min: 1, max: 9 }), passes(5, { min: 6 }), passes(5, { max: 4 }));
};
