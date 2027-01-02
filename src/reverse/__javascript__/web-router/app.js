'use strict';
// A router with params, nested mounts, middleware and error handlers, as web frameworks have them.
const toRegex = (path, end) => {
	const keys = [];
	const src = path
		.replace(/\/$/, '')
		.replace(/\/:(\w+)(\(([^)]+)\))?(\?)?/g, (_, k, __, pat, opt) => {
			keys.push(k);
			return opt ? `(?:/(${pat || '[^/]+'}))?` : `/(${pat || '[^/]+'})`;
		})
		.replace(/\*/g, () => {
			keys.push(keys.filter((k) => typeof k === 'number').length);
			return '(.*)';
		});
	return { keys, re: new RegExp('^' + src + (end ? '/?$' : '(?=/|$)'), 'i') };
};
function Router() {
	const router = (req, res, next) => router.handle(req, res, next);
	router.stack = [];
	router.params = {};
	Object.assign(router, Router.methods);
	return router;
}
Router.methods = {
	use(path, ...fns) {
		if (typeof path !== 'string') {
			fns.unshift(path);
			path = '';
		}
		for (const fn of fns.flat())
			this.stack.push({ ...toRegex(path, false), fn, method: null, path });
		return this;
	},
	param(name, fn) {
		(this.params[name] ||= []).push(fn);
		return this;
	},
	route(path) {
		const r = this;
		const api = {
			get(...f) {
				r.get(path, ...f);
				return api;
			},
			post(...f) {
				r.post(path, ...f);
				return api;
			},
		};
		return api;
	},
	handle(req, res, done) {
		const { stack, params } = this;
		const outer = { url: req.url, params: req.params };
		let i = 0;
		const next = (err) => {
			req.url = outer.url;
			req.params = outer.params;
			if (err === 'router') return done();
			const layer = stack[i++];
			if (!layer) return done(err);
			const path = req.url.split('?')[0];
			const m = layer.re.exec(path);
			if (!m || (layer.method && layer.method !== req.method)) return next(err);
			if (!!err !== (layer.fn.length === 4)) return next(err);
			const own = {};
			layer.keys.forEach((k, n) => {
				if (m[n + 1] !== undefined) own[k] = decodeURIComponent(m[n + 1]);
			});
			req.params = { ...outer.params, ...own };
			if (!layer.method) req.url = req.url.slice(m[0].length) || '/';
			const checks = Object.keys(own).flatMap((k) => (params[k] || []).map((f) => [f, own[k]]));
			const step = (e) => {
				if (e) return next(e);
				const c = checks.shift();
				try {
					if (c) return c[0](req, res, step, c[1]);
					if (err) layer.fn(err, req, res, next);
					else layer.fn(req, res, next);
				} catch (x) {
					next(x);
				}
			};
			step();
		};
		next();
	},
};
for (const m of ['get', 'post'])
	Router.methods[m] = function (path, ...fns) {
		for (const fn of fns)
			this.stack.push({ ...toRegex(path, true), fn, method: m.toUpperCase(), path });
		return this;
	};
exports.main = function () {
	const app = Router(),
		api = Router(),
		log = [];
	app.use((req, res, next) => {
		log.push(req.method[0] + req.url);
		next();
	});
	api.param('id', (req, res, next, id) => {
		if (!/^\d+$/.test(id)) return next(new Error('bad id ' + id));
		req.item = { id: Number(id) };
		next();
	});
	api.get('/items/:id', (req, res) => res.send(`item ${JSON.stringify(req.item)} ${req.params.v}`));
	api
		.route('/items')
		.get((req, res) => res.send('all ' + req.url))
		.post((req, res, next) => next('router'));
	api.get('/boom', () => {
		throw new TypeError('boom');
	});
	app.use('/api/:v', api);
	app.get('/files/*', (req, res) => res.send('file ' + req.params[0]));
	app.get(
		'/u/:name/:tab(a|b)?',
		(req, res, next) => (req.params.tab ? next() : res.send('user ' + req.params.name)),
		(req, res) => res.send(`tab ${req.params.tab}`),
	);
	app.use((err, req, res, next) => {
		if (err.message === 'pass') return next(err);
		res.send(`${err.name}: ${err.message} at ${req.url}`, 500);
	});
	const call = (method, url) => {
		const res = {
			send(body, status = 200) {
				console.log(method, url, '->', status, body);
			},
		};
		app({ method, url, params: {} }, res, (e) =>
			res.send(e ? 'fatal ' + e.message : 'not found', e ? 500 : 404),
		);
	};
	for (const u of [
		'/api/v1/items/42?x=1',
		'/api/v1/items/abc',
		'/API/v2/items',
		'/api/v1/boom',
		'/files/a/b%20c.txt',
		'/u/Ann',
		'/u/Ann/b',
		'/u/Ann/c',
		'/nope',
	])
		call('GET', u);
	call('POST', '/api/v1/items');
	console.log(log.length, log[2]);
};
