// The external data types a host makes constructible in plain Basic (`New sample.data.Item`): a
// snapshot of its exact names, and a limit on how many one run creates.
import { VbaRuntimeError, vObj, type Value, type VbaObject } from 'vba-interpreter/runtime';

const MAX_TYPES = 256;

export class DataStructs {
	private readonly factories = new Map<string, () => VbaObject>();
	private readonly instances = new WeakSet<VbaObject>();
	private made = 0;

	constructor(
		entries: Readonly<Record<string, () => VbaObject>> = {},
		private readonly limit = 4096,
	) {
		if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Invalid maxDataStructs');
		const names = Object.keys(entries);
		if (names.length > MAX_TYPES) throw new RangeError('Too many data structure types');
		for (const name of names) {
			const factory = entries[name];
			if (typeof factory !== 'function') throw new TypeError('Expected a data structure factory');
			this.factories.set(name, factory);
		}
	}

	names(): Iterable<string> {
		return this.factories.keys();
	}

	/** A new run starts counting again. */
	begin(): void {
		this.made = 0;
	}

	readonly create = (name: string): Value => {
		const factory = this.factories.get(name);
		if (!factory) throw new VbaRuntimeError(429);
		if (++this.made > this.limit) throw new VbaRuntimeError(7);
		const value = factory();
		if (!value || this.instances.has(value) || !isObject(value))
			throw new VbaRuntimeError(429, 'Expected a fresh data structure');
		this.instances.add(value);
		return vObj(value);
	};
}

const isObject = (o: VbaObject): boolean =>
	[o.get, o.let, o.set, o.call, o.typeName].every((f) => typeof f === 'function');
