// Function values that are called with fewer arguments than they have, middleware that calls what may
// not be there, results of Promise.allSettled, and Object.assign of a list of objects.
const compose = (steps) => (ctx, next) => {
	let last = -1;
	const go = (i) => {
		if (i <= last) return Promise.reject(new Error('next() called multiple times'));
		last = i;
		const step = i === steps.length ? next : steps[i];
		if (!step) return Promise.resolve('end');
		try {
			return Promise.resolve(step(ctx, () => go(i + 1)));
		} catch (e) {
			return Promise.reject(e);
		}
	};
	return go(0);
};

const label = (unit) => (amount, note) => {
	const more = note;
	return `${amount}${unit}${more ? ` (${more})` : ''}`;
};

const counted = (word) => (n, items) => `${word}${n}:${items ? items.length : 'none'}`;

const totals = (rows, by, sums) => {
	const groups = new Map();
	for (const r of rows) {
		if (!groups.has(r[by])) groups.set(r[by], []);
		groups.get(r[by]).push(r);
	}
	return [...groups].map(([key, of]) =>
		Object.assign({ [by]: key }, ...Object.entries(sums).map(([name, f]) => ({ [name]: f(of) }))),
	);
};

exports.main = async function () {
	const kg = label('kg');
	console.log(kg(2), kg(3, 'net'));
	const c = counted('n');
	console.log(c(1), c(2, []), c(3, [7]));
	console.log(Object.assign({ a: 1 }, ...[]).a, JSON.stringify(Object.assign({}, { a: 1 }, ...[{ b: 2 }], { c: 3 })));

	const rows = [
		{ city: 'Rome', n: 3 },
		{ city: 'Oslo', n: 5 },
		{ city: 'Rome', n: 4 },
	];
	const sums = { total: (of) => of.reduce((t, r) => t + r.n, 0), count: (of) => of.length };
	console.log(JSON.stringify(totals(rows, 'city', sums)));

	const ctx = { log: [] };
	const wrap = (name) => async (x, next) => {
		x.log.push(name);
		const r = await next();
		x.log.push('/' + name);
		return r;
	};
	console.log(await compose([wrap('a'), wrap('b')])(ctx), ctx.log.join(' '));
	console.log(await compose([wrap('c')])(ctx, async () => 'last'));
	try {
		await compose([
			async (x, next) => {
				await next();
				await next();
			},
		])(ctx);
	} catch (e) {
		console.log(e.message);
	}

	const job = (n) => async () => {
		if (n === 2) throw new Error('two');
		return n * 10;
	};
	const results = await Promise.allSettled([1, 2, 3].map((n) => job(n)()));
	console.log(results.map((r) => r.value ?? r.reason.message).join());
};
