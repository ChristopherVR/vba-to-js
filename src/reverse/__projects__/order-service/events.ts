import type { Listener } from './types';
export type Events = {
	'order.paid': { id: string; total: number };
	'stock.low': { name: string; left: number };
};
export class Bus<M extends Record<string, unknown>> {
	private readonly map: { [K in keyof M]?: Listener<M[K]>[] } = {};
	on<K extends keyof M>(type: K, f: Listener<M[K]>): () => void {
		(this.map[type] ??= []).push(f);
		return () => {
			this.map[type] = this.map[type]?.filter((g) => g !== f);
		};
	}
	emit<K extends keyof M>(type: K, event: M[K]): number {
		const list = this.map[type] ?? [];
		for (const f of list) f(event);
		return list.length;
	}
}
export const bus = new Bus<Events>();
