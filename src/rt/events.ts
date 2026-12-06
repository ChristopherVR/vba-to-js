// Events: `RaiseEvent` in a class module, and `WithEvents` variables whose handlers
// (`var_Event` procedures) are connected to whatever object the variable holds.
import {
	VbaRuntimeError,
	type EventSink,
	type MaybePromise,
	type Ref,
	type Value,
	type VbaObject,
} from 'vba-interpreter/runtime';
import { isRef, type LateProc } from './adapt';
import type { ClassInstance } from './classes';
import { isP } from './objects';

/** `RaiseEvent Name(args)` from inside a class instance. */
export function raiseEvent(self: ClassInstance, name: string, args: readonly Ref[]): Promise<void> {
	return self.events.raise(self, name, args);
}

/** The connection of one `WithEvents` variable: re-pointed on every `Set`. */
export class EventSlot {
	private disconnect: (() => void) | undefined;

	/**
	 * Connects `obj`'s events to `handlers` (lower-case event name -> handler), dropping the
	 * previous connection. Nothing connects to `Nothing` or an object without events.
	 */
	bind(obj: Value, handlers: ReadonlyMap<string, LateProc>, self: unknown): void {
		this.disconnect?.();
		this.disconnect = undefined;
		if (obj.vt !== 9) throw new VbaRuntimeError(424);
		const target: VbaObject | null = obj.v;
		if (!target?.connect) return;
		const sink: EventSink = {
			fire: (_source, event, args): MaybePromise<void> => {
				const handler = handlers.get(event.toLowerCase());
				if (!handler) return undefined;
				const r = handler(args.filter(isRef), self);
				return isP(r) ? r.then(() => undefined) : undefined;
			},
		};
		this.disconnect = target.connect(sink);
	}

	unbind(): void {
		this.disconnect?.();
		this.disconnect = undefined;
	}
}
