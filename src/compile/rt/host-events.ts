// Document events a host queued while a statement waited on it (`takeHostEvents`): they run in the
// same run, after that statement and before the next, so a handler sees the change that caused it
// and its caller goes on only when the handlers are done. A chain of `next` events (a modal
// dialog) keeps the statement waiting until it ends.
import { copyValue, tempRef, VbaAbort, VbaRuntimeError } from 'vba-interpreter/runtime';
import type { VbaExecLimits } from 'vba-interpreter/exec';
import type { ClassInstance } from './classes';
import type { EventCalls } from './event-calls';
import type { RunSlot } from './guard';
import type { HostEvent } from './host-options';

const MAX_BATCH = 64;
const MAX_CONTINUATIONS = 4096;

export class HostEvents {
	private readonly limit: number;

	constructor(
		private readonly take: (() => readonly HostEvent[]) | undefined,
		limits: VbaExecLimits,
		private readonly slot: RunSlot,
		private readonly events: EventCalls,
		private readonly documents: ReadonlyMap<string, ClassInstance>,
	) {
		this.limit = Math.min(MAX_BATCH, limits.maxArrayElements);
	}

	/** After a statement that waited: the events that wait, if any. */
	readonly deliver = (): Promise<void> | undefined => {
		this.slot.waited = false;
		const events = this.take?.() ?? [];
		return events.length > 0 ? this.run(events) : undefined;
	};

	/** The events of the last statement of a run. */
	last(): Promise<void> | undefined {
		return this.take && this.slot.waited ? this.deliver() : undefined;
	}

	private async run(events: readonly HostEvent[]): Promise<void> {
		if (events.length > this.limit) throw new VbaRuntimeError(7);
		for (const first of events) {
			const key = first.module.toLowerCase();
			const doc = this.documents.get(key);
			if (!doc?.host) continue;
			let e: HostEvent | undefined = first;
			while (e) {
				if (e.module.toLowerCase() !== key) throw new VbaRuntimeError(5);
				await this.handle(doc, e);
				e = e.next ? await this.next(e.next) : undefined;
			}
		}
	}

	private async handle(doc: ClassInstance, e: HostEvent): Promise<void> {
		if (e.args.length > this.limit) throw new VbaRuntimeError(7);
		const h = doc.cls.handlers.get(`${e.prefix ?? doc.typeName()}_${e.event}`.toLowerCase());
		if (!h) return;
		const args = e.args.map((v) => tempRef(copyValue(v)));
		await this.events.unhandled(() => this.events.run(h, doc, args));
	}

	private async next(wait: NonNullable<HostEvent['next']>): Promise<HostEvent | undefined> {
		const { slot } = this;
		if (++slot.continuations > MAX_CONTINUATIONS)
			throw new VbaAbort('limit', 'Too many host event continuations');
		if (slot.g.step()) await slot.park();
		slot.g.poll();
		return slot.park(wait());
	}
}
