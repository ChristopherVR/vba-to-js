type Handler<T> = (payload: T) => void;
export class Emitter<M extends Record<string, unknown>> {
	private handlers: { [K in keyof M]?: Set<Handler<M[K]>> } = {};
	on<K extends keyof M>(type: K, h: Handler<M[K]>): () => void {
		(this.handlers[type] ??= new Set()).add(h);
		return () => void this.handlers[type]?.delete(h);
	}
	once<K extends keyof M>(type: K, h: Handler<M[K]>) {
		const off = this.on(type, (p) => {
			off();
			h(p);
		});
		return off;
	}
	emit<K extends keyof M>(type: K, payload: M[K]): number {
		const all = [...(this.handlers[type] ?? [])];
		all.forEach((h) => h(payload));
		return all.length;
	}
}
