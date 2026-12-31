// Event bus with typed payloads, once-handlers, priorities and a middleware pipeline.
interface Events {
	login: { user: string };
	logout: { user: string; reason?: string };
	tick: number;
}
type Handler<T> = (payload: T) => void | boolean;
class Bus {
	private handlers = new Map<
		keyof Events,
		{ fn: Handler<any>; priority: number; once: boolean }[]
	>();
	on<K extends keyof Events>(
		name: K,
		fn: Handler<Events[K]>,
		{ priority = 0, once = false } = {},
	): () => void {
		const list = this.handlers.get(name) ?? [];
		const entry = { fn, priority, once };
		list.push(entry);
		list.sort((a, b) => b.priority - a.priority);
		this.handlers.set(name, list);
		return () => {
			const i = list.indexOf(entry);
			if (i >= 0) list.splice(i, 1);
		};
	}
	emit<K extends keyof Events>(name: K, payload: Events[K]): number {
		let called = 0;
		for (const h of [...(this.handlers.get(name) ?? [])]) {
			called++;
			if (h.once) this.off(name, h.fn);
			if (h.fn(payload) === false) break;
		}
		return called;
	}
	off<K extends keyof Events>(name: K, fn: Handler<Events[K]>): void {
		const list = this.handlers.get(name);
		if (!list) return;
		const i = list.findIndex((h) => h.fn === fn);
		if (i !== -1) list.splice(i, 1);
	}
}
type Ctx = { path: string; log: string[]; status?: number };
type Middleware = (ctx: Ctx, next: () => void) => void;
function compose(...fns: Middleware[]): (ctx: Ctx) => Ctx {
	return (ctx) => {
		const run = (i: number): void => {
			const fn = fns[i];
			if (fn) fn(ctx, () => run(i + 1));
		};
		run(0);
		return ctx;
	};
}
export function main(): void {
	const bus = new Bus();
	const seen: string[] = [];
	const stop = bus.on('login', ({ user }) => {
		seen.push(`a:${user}`);
	});
	bus.on(
		'login',
		(e) => {
			seen.push('b:' + e.user);
			return e.user !== 'root';
		},
		{ priority: 5 },
	);
	bus.on(
		'logout',
		({ user, reason = 'none' }) => {
			seen.push(`${user} left (${reason})`);
		},
		{ once: true },
	);
	bus.on('tick', (n) => {
		seen.push('t' + n * 2);
	});
	console.log(bus.emit('login', { user: 'ann' }), bus.emit('login', { user: 'root' }));
	stop();
	console.log(
		bus.emit('login', { user: 'bob' }),
		bus.emit('logout', { user: 'bob' }),
		bus.emit('logout', { user: 'x', reason: 'y' }),
	);
	bus.emit('tick', 21);
	console.log(seen.join(' | '));
	const pipe = compose(
		(c, next) => {
			c.log.push('>');
			next();
			c.log.push('<');
		},
		(c, next) => {
			if (c.path.startsWith('/admin')) {
				c.status = 403;
				return;
			}
			next();
		},
		(c) => {
			c.status = 200;
			c.log.push(c.path.slice(1).toUpperCase());
		},
	);
	for (const path of ['/home', '/admin/x']) {
		const r = pipe({ path, log: [] });
		console.log(r.status, r.log.join(''));
	}
}
