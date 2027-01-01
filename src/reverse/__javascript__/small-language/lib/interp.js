'use strict';
class Return {
	constructor(value) {
		this.value = value;
	}
}
class Env {
	constructor(parent) {
		this.parent = parent;
		this.vars = Object.create(null);
	}
	find(name) {
		for (let e = this; e; e = e.parent) if (name in e.vars) return e;
		throw new ReferenceError(`${name} is not defined`);
	}
}
const OPS = {
	'+': (a, b) => a + b,
	'-': (a, b) => a - b,
	'*': (a, b) => a * b,
	'/': (a, b) => a / b,
	'%': (a, b) => a % b,
	'<': (a, b) => a < b,
	'>': (a, b) => a > b,
	'<=': (a, b) => a <= b,
	'>=': (a, b) => a >= b,
	'==': (a, b) => a === b,
	'!=': (a, b) => a !== b,
};
function createRunner(print) {
	let steps = 0;
	const visit = {
		block(n, env) {
			const own = new Env(env);
			for (const s of n.body) run(s, own);
		},
		let(n, env) {
			env.vars[n.name] = run(n.value, env);
		},
		set(n, env) {
			return (env.find(n.name).vars[n.name] = run(n.value, env));
		},
		if(n, env) {
			if (run(n.test, env)) run(n.then, env);
			else if (n.other) run(n.other, env);
		},
		while(n, env) {
			while (run(n.test, env)) run(n.body, env);
		},
		fn(n, env) {
			env.vars[n.name] = { params: n.params, body: n.body, env };
		},
		return(n, env) {
			throw new Return(run(n.value, env));
		},
		print(n, env) {
			print(String(run(n.value, env)));
		},
		expr(n, env) {
			run(n.value, env);
		},
		lit: (n) => n.value,
		var: (n, env) => env.find(n.name).vars[n.name],
		neg: (n, env) => -run(n.value, env),
		not: (n, env) => !run(n.value, env),
		bin(n, env) {
			if (n.op === '&&') return run(n.left, env) && run(n.right, env);
			if (n.op === '||') return run(n.left, env) || run(n.right, env);
			return OPS[n.op](run(n.left, env), run(n.right, env));
		},
		call(n, env) {
			const f = env.find(n.name).vars[n.name];
			const args = n.args.map((a) => run(a, env));
			const own = new Env(f.env);
			f.params.forEach((p, i) => {
				own.vars[p] = args[i];
			});
			try {
				run(f.body, own);
			} catch (e) {
				if (e instanceof Return) return e.value;
				throw e;
			}
		},
	};
	function run(n, env) {
		if (++steps > 20000) throw new Error('too many steps');
		return visit[n.type](n, env);
	}
	return {
		run: (ast) => run(ast, null),
		get steps() {
			return steps;
		},
	};
}
module.exports = { createRunner, Env };
