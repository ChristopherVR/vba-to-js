type Handler<T> = (p: T) => void;
class Emitter<E extends Record<string, unknown>> {
	private m = new Map<keyof E, Set<Handler<any>>>();
	on<K extends keyof E>(k: K, h: Handler<E[K]>): () => void {
		if (!this.m.has(k)) this.m.set(k, new Set());
		this.m.get(k)!.add(h);
		return () => this.off(k, h);
	}
	off<K extends keyof E>(k: K, h: Handler<E[K]>): void {
		this.m.get(k)?.delete(h);
	}
	emit<K extends keyof E>(k: K, p: E[K]): void {
		this.m.get(k)?.forEach((h) => h(p));
	}
	once<K extends keyof E>(k: K, h: Handler<E[K]>): void {
		const off = this.on(k, (p) => {
			off();
			h(p);
		});
	}
	count(): number {
		return [...this.m.values()].reduce((n, s) => n + s.size, 0);
	}
}
type Ev = { add: { id: number }; done: string };
class View {
	rows: number[] = [];
	last = '';
	constructor(private bus: Emitter<Ev>) {
		this.onAdd = this.onAdd.bind(this);
		bus.on('add', this.onAdd);
		bus.on('done', this.onDone.bind(this));
	}
	onAdd({ id }: { id: number }): void {
		this.rows.push(id);
	}
	onDone(s: string): void {
		this.last = s;
	}
	dispose(): void {
		this.bus.off('add', this.onAdd);
	}
}
export function views(): void {
	const bus = new Emitter<Ev>();
	const v = new View(bus);
	const { emit } = { emit: bus.emit.bind(bus) };
	emit('add', { id: 1 });
	bus.emit('add', { id: 2 });
	bus.once('done', (s) => console.log('once', s));
	bus.emit('done', 'x');
	bus.emit('done', 'y');
	console.log(v.rows.join(), v.last, bus.count());
	v.dispose();
	bus.emit('add', { id: 3 });
	console.log(v.rows.length, bus.count());
}
