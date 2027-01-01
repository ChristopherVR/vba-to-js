class Router {
	constructor() {
		this.routes = [];
	}
	get(pattern, handler) {
		const keys = [];
		const parts = pattern.split('/').filter(Boolean);
		parts.forEach((p) => {
			if (p[0] === ':') keys.push(p.slice(1));
		});
		this.routes.push({ parts, keys, handler });
		return this;
	}
	match(url) {
		const given = url.split('/').filter(Boolean);
		for (const r of this.routes) {
			if (r.parts.length !== given.length) continue;
			const params = {};
			let ok = true;
			for (let i = 0; i < given.length; i++) {
				const p = r.parts[i];
				if (p[0] === ':') params[p.slice(1)] = given[i];
				else if (p !== given[i]) {
					ok = false;
					break;
				}
			}
			if (ok) return { handler: r.handler, params };
		}
		return null;
	}
}
module.exports = Router;
