type Handler<E> = (e: E) => void | boolean;
export class Bus<M extends Record<string, unknown>> {
	private readonly map: { [K in keyof M]?: Handler<M[K]>[] } = {};
	on<K extends keyof M>(k: K, h: Handler<M[K]>) {
		(this.map[k] ??= []).push(h);
		return this;
	}
	off<K extends keyof M>(k: K, h: Handler<M[K]>) {
		const l = this.map[k];
		const i = l?.indexOf(h) ?? -1;
		if (i >= 0) l!.splice(i, 1);
		return i >= 0;
	}
	emit<K extends keyof M>(k: K, e: M[K]) {
		let n = 0;
		for (const h of [...(this.map[k] ?? [])]) {
			n++;
			if (h(e) === false) break;
		}
		return n;
	}
}
