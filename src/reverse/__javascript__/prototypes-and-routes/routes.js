const routes = [];
const app = {
	use(f) {
		routes.push({ f });
		return app;
	},
	get(p, f) {
		routes.push({ p: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), f });
		return app;
	},
	handle(url) {
		const req = { url, params: {} };
		const res = {
			body: null,
			send(b) {
				this.body = b;
				return this;
			},
		};
		let i = 0;
		const next = (err) => {
			if (err) {
				res.send('err ' + err.message);
				return;
			}
			const r = routes[i++];
			if (!r) return void res.send('404');
			const m = r.p ? r.p.exec(url) : null;
			if (r.p && !m) return next();
			req.params = m ? { ...m.groups } : {};
			try {
				r.f(req, res, next);
			} catch (e) {
				next(e);
			}
		};
		next();
		return res.body;
	},
};
exports.show = function () {
	const seen = [];
	app
		.use((q, s, n) => {
			seen.push(q.url);
			n();
		})
		.get('/u/:id', (q, s) => s.send('user ' + q.params.id))
		.get('/boom', () => {
			throw new Error('bang');
		});
	console.log(app.handle('/u/42'), app.handle('/boom'), app.handle('/x'), seen);
};
