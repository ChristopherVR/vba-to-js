// Plug-ins with dependencies, life cycles and typed events.
interface Events {
	start: { at: number };
	stop: undefined;
	say: { who: string; text: string };
}
interface Plugin {
	readonly id: string;
	readonly deps?: readonly string[];
	setup(host: Host): void | (() => void);
}
class Host {
	private readonly on = new Map<keyof Events, Set<(e: any) => void>>();
	private readonly live: { p: Plugin; undo?: () => void }[] = [];
	readonly notes: string[] = [];
	listen<E extends keyof Events>(e: E, f: (x: Events[E]) => void): () => void {
		const s = this.on.get(e) ?? new Set();
		this.on.set(e, s.add(f));
		return () => s.delete(f);
	}
	emit<E extends keyof Events>(e: E, ...[x]: Events[E] extends undefined ? [] : [Events[E]]) {
		this.on.get(e)?.forEach((f) => f(x));
		return this;
	}
	load(...ps: Plugin[]) {
		const left = [...ps];
		while (left.length) {
			const i = left.findIndex((p) =>
				(p.deps ?? []).every((d) => this.live.some((l) => l.p.id === d)),
			);
			if (i < 0) throw new Error('stuck: ' + left.map((p) => p.id));
			const [p] = left.splice(i, 1);
			const undo = p!.setup(this);
			this.live.push(undo ? { p: p!, undo } : { p: p! });
			this.notes.push('+' + p!.id);
		}
		return this;
	}
	unload() {
		for (let l = this.live.pop(); l; l = this.live.pop()) {
			l.undo?.();
			this.notes.push('-' + l.p.id);
		}
	}
}
const logger: Plugin = {
	id: 'log',
	setup(h) {
		const off = [
			h.listen('say', ({ who, text }) => h.notes.push(who + ':' + text)),
			h.listen('start', (e) => h.notes.push('at ' + e.at)),
		];
		return () => off.forEach((f) => f());
	},
};
class Echo implements Plugin {
	readonly id = 'echo';
	readonly deps = ['log'];
	private n = 0;
	constructor(private readonly max: number) {}
	setup(h: Host) {
		h.listen('say', (e) => {
			if (e.who !== 'echo' && this.n++ < this.max)
				h.emit('say', { who: 'echo', text: e.text.toUpperCase() });
		});
	}
}
interface Repo<T extends { id: number }> {
	items: T[];
	find(id: number): T | undefined;
	upsert(x: T): boolean;
}
const repo = <T extends { id: number }>(): Repo<T> => ({
	items: [],
	find(id) {
		return this.items.find((x) => x.id === id);
	},
	upsert(x) {
		const i = this.items.findIndex((y) => y.id === x.id);
		if (i < 0) this.items.push(x);
		else this.items[i] = { ...this.items[i], ...x };
		return i < 0;
	},
});
function records(): void {
	const r = repo<{ id: number; n: string; k?: number }>();
	console.log(r.upsert({ id: 1, n: 'a', k: 7 }), r.upsert({ id: 1, n: 'b' }));
	console.log(r.find(1), r.find(2)?.n);
}

export function main(): void {
	records();
	const h = new Host().load(new Echo(1), logger);
	h.emit('start', { at: 5 })
		.emit('say', { who: 'ann', text: 'hi' })
		.emit('say', { who: 'bo', text: 'yo' })
		.emit('stop');
	h.unload();
	h.emit('say', { who: 'x', text: 'y' });
	console.log(h.notes);
	try {
		new Host().load({ id: 'q', deps: ['none'], setup() {} });
	} catch (e) {
		console.log((e as Error).message);
	}
}
