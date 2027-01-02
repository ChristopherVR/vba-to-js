'use strict';
// Methods that only the running program names: a state machine, a command table, routes and events.

class Machine {
	constructor(state) {
		this.state = state;
		this.log = [];
	}

	go(event) {
		const handler = this[this.state + '_' + event];
		if (!handler) {
			this.log.push('ignored ' + event);
			return this.state;
		}
		const next = handler.call(this, event);
		if (next) this.state = next;
		return this.state;
	}

	idle_start(event) {
		this.log.push(event);
		return 'running';
	}

	running_stop() {
		return 'idle';
	}

	running_tick() {}
}

const commands = {
	total: 0,
	limit: 50,
	add(a, b) {
		this.total += a + b;
		return this.total;
	},
	negate(a) {
		return -a;
	},
	twice(a) {
		return this.add(a, a);
	},
	half: (a) => a / 2,
};

function execute(name, ...args) {
	const command = commands[name];
	return typeof command === 'function' ? commands[name](...args) : 'no command ' + name;
}

class Controller {
	constructor() {
		this.hits = 0;
	}

	index(req) {
		this.hits++;
		return 'index of ' + req.path;
	}

	show(req, res, next) {
		this.hits++;
		return 'show ' + req.path + ', next is ' + typeof next;
	}

	count(...all) {
		return all.length + ' given';
	}
}

class Events {
	constructor() {
		this.seen = [];
	}

	fire(name, ...args) {
		const method = 'on' + name[0].toUpperCase() + name.slice(1);
		if (this[method]) this[method](...args);
		else this.seen.push('?' + name);
		return this;
	}

	onOpen(file) {
		this.seen.push('open ' + file);
	}

	onClose() {
		this.seen.push('close');
	}
}

exports.main = function () {
	const machine = new Machine('idle');
	console.log(['stop', 'start', 'tick', 'start', 'stop'].map((e) => machine.go(e)).join());
	console.log(machine.log);

	console.log(execute('add', 1, 2), execute('twice', 4), execute('negate', 3), execute('half', 5));
	console.log(execute('limit'), execute('drop', 1));
	for (const key of ['limit', 'negate', 'none']) console.log(key, typeof commands[key]);

	const controller = new Controller();
	const routes = {};
	for (const [path, method] of [
		['/', 'index'],
		['/one', 'show'],
		['/all', 'count'],
	])
		routes[path] = controller[method].bind(controller);
	// One takes less than it is given, and another more.
	console.log(routes['/']({ path: '/' }, {}, () => 0));
	console.log(routes['/one']({ path: '/one' }));
	console.log(routes['/all'](1, 2, 3), controller.hits);

	console.log(new Events().fire('open', 'a.txt', 1).fire('zip').fire('close').seen.join());
};
