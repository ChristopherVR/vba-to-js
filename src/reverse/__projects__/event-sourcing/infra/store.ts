import type { Event, State } from '../domain/account';
import { apply, initial } from '../domain/account';
export class EventStore {
	readonly #events = new Map<string, Event[]>();
	append(id: string, ...events: Event[]): number {
		const list = this.#events.get(id) ?? [];
		list.push(...events);
		this.#events.set(id, list);
		return list.length;
	}
	load(id: string, upTo = Infinity): State {
		return (this.#events.get(id) ?? []).slice(0, upTo).reduce(apply, initial());
	}
	*stream(filter?: (e: Event) => boolean): Generator<[string, Event]> {
		for (const [id, list] of this.#events)
			for (const e of list) if (!filter || filter(e)) yield [id, e];
	}
	get size(): number {
		let n = 0;
		this.#events.forEach((l) => {
			n += l.length;
		});
		return n;
	}
}
