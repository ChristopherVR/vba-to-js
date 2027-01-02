// Functions that give a text or null, without types to say so, and what is compared with them.
function Lexer(src) {
	this.src = src;
	this.i = 0;
}
Lexer.prototype.next = function () {
	var m = /^\s*(\d+|[-+*\/()])/.exec(this.src.slice(this.i));
	if (!m) return null;
	this.i += m[0].length;
	return m[1];
};

function evaluate(src) {
	var lexer = new Lexer(src);
	var token = lexer.next();
	function atom() {
		var t = token;
		token = lexer.next();
		if (t === '(') {
			var v = sum();
			token = lexer.next();
			return v;
		}
		if (t === '-') return -atom();
		return parseInt(t, 10);
	}
	function product() {
		var v = atom();
		while (token === '*' || token === '/') {
			var op = token;
			token = lexer.next();
			v = op === '*' ? v * atom() : v / atom();
		}
		return v;
	}
	function sum() {
		var v = product();
		while (token === '+' || token === '-') {
			var op = token;
			token = lexer.next();
			v = op === '+' ? v + product() : v - product();
		}
		return v;
	}
	return sum();
}

var cache = {};
function load(key) {
	if (cache.hasOwnProperty(key)) return cache[key];
	return (cache[key] = key === 'n' ? null : key === 'o' ? { a: 1 } : key.toUpperCase());
}

// A default before a rest parameter, in an object and in what a function makes.
const log = {
	lines: [],
	write(level, sep = ' ', ...parts) {
		this.lines.push(level + sep + parts.join(sep));
		return this;
	},
};
function counter() {
	let n = 0;
	const label = (name, mark = '#', ...rest) => name + mark + rest.length;
	return {
		label,
		bump(by = 1, ...tags) {
			n += by;
			return tags.length ? tags.join('+') + n : n;
		},
	};
}

// Two lists that the workers share with the function that makes them.
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function pool(tasks, size) {
	const out = [];
	const order = [];
	let next = 0;
	async function worker(id) {
		while (next < tasks.length) {
			const i = next++;
			try {
				out[i] = await tasks[i]();
			} catch (err) {
				out[i] = `failed: ${err.message}`;
			}
			order.push(`${id}:${i}`);
		}
	}
	await Promise.all(Array.from({ length: size }, (_, k) => worker(k)));
	return { out, order };
}

exports.main = async function () {
	console.log(evaluate('2 * (3 + 4) - -1'), evaluate('10/4'), new Lexer('').next());
	var t = new Lexer('x').next();
	console.log(t === '*', t !== '*', t == null);
	switch (t) {
		case '*':
			console.log('star');
			break;
		default:
			console.log('other');
	}
	['n', 'o', 'x', 'n'].forEach(function (key) {
		var v = load(key);
		console.log(key, v === 'X', v !== 'X', v && v.a === 1);
	});
	const nodes = [{ tag: 'a', text: null }, { tag: null, text: 'hi' }, { tag: 'b' }];
	for (const { tag, text } of nodes)
		console.log(tag === 'a' ? 'link' : tag === null ? 'text' : 'other', text === 'hi');
	log.write('a').write('b', '-', 1, 2);
	log.write('c', ':', ...['p', 'q']);
	console.log(log.lines.join('|'));
	const c = counter();
	console.log(c.bump(), c.bump(2, 'a', 'b'), c.label('x'), c.label('y', '!', 1, 2));
	const jobs = [30, 10, 20, 5].map((ms, i) => async () => {
		await sleep(ms);
		if (i === 2) throw new Error('late');
		return i * 10;
	});
	const done = await pool(jobs, 2);
	console.log(done.out.join('|'), done.order.length);
};
