// VBA events in translated classes. `Event Changed(ByVal n As Long)` becomes a field
// `readonly Changed = new VbEvent<[n: Long]>()`, `RaiseEvent Changed(5)` becomes
// `this.Changed.raise(5)`, and a `WithEvents` variable is wired to its `name_Event` handler
// methods by `hookEvents` when it is assigned, or by `watchEvents` wherever it is assigned from.
import { runHandler } from './form-registry';
import { findHandler } from './lookup';

/** An event a class raises. */
export class VbEvent<A extends unknown[] = unknown[]> {
	private readonly handlers = new Set<(...args: A) => void>();

	/** Adds a handler; returns the function that removes it. */
	connect(handler: (...args: A) => void): () => void {
		this.handlers.add(handler);
		return () => this.handlers.delete(handler);
	}

	/** `RaiseEvent`: calls every handler in the order they connected. */
	raise(...args: A): void {
		for (const handler of [...this.handlers]) handler(...args);
	}
}

const hooks = new WeakMap<object, Map<string, () => void>>();

/**
 * `Set mSource = value` for a `WithEvents` variable named `variable` of `owner`: disconnects the
 * previous object's events and connects each event of `value` to the owner's
 * `variable_EventName` method, when it has one (as VBA's naming convention binds them). Returns
 * `value`.
 */
export function hookEvents<T>(owner: object, variable: string, value: T): T {
	let byVariable = hooks.get(owner);
	if (!byVariable) {
		byVariable = new Map();
		hooks.set(owner, byVariable);
	}
	unhookEvents(owner, variable);
	if (typeof value !== 'object' || value === null) return value;
	const undo: (() => void)[] = [];
	const methods = owner as Record<string, unknown>;
	for (const [name, event] of Object.entries(value)) {
		if (!(event instanceof VbEvent)) continue;
		const key = findHandler(owner, `${variable}_${name}`);
		const handler = key && methods[key];
		if (typeof handler === 'function') {
			undo.push(
				event.connect((...args: unknown[]) => runHandler(() => handler.apply(owner, args))),
			);
		}
	}
	byVariable.set(variable, () => undo.forEach((f) => f()));
	return value;
}

/** Disconnects the handlers of the `WithEvents` variable `variable`: its object is given up. */
export function unhookEvents(owner: object, variable: string): void {
	const byVariable = hooks.get(owner);
	byVariable?.get(variable)?.();
	byVariable?.delete(variable);
}

/**
 * Makes the fields `variables` of a new instance `WithEvents` variables whoever assigns them: a
 * Public one can be set from any module, and by name through an `Object`.
 */
export function watchEvents(owner: object, ...variables: string[]): void {
	for (const name of variables) {
		let current: unknown = Reflect.get(owner, name);
		// A field that counts its reference already has accessors, which go on counting.
		const field = Object.getOwnPropertyDescriptor(owner, name);
		const store = field?.set?.bind(owner) ?? ((value: unknown) => void (current = value));
		Object.defineProperty(owner, name, {
			configurable: true,
			enumerable: true,
			get: field?.get ?? (() => current),
			set: (value: unknown) => store(hookEvents(owner, name, value)),
		});
	}
}
