// Keep the in-memory scripting objects behind their VBA interface. A proxy supplies property
// syntax and the helpers route calls, indexes and enumeration to the same object. The two maps
// preserve identity when objects move through a Variant, a Collection or a Dictionary.
import {
	enumerateObject,
	notSupported,
	VbaRuntimeError,
	type MaybePromise,
	type Value,
	type VbaObject,
} from 'vba-interpreter/runtime';
import type { ElementCodec } from './array-store';
import type { Variant } from './values';

export const objects = new WeakMap<object, RuntimeObject>();
export const views = new WeakMap<VbaObject, object>();

/** An object already exposed to this translation, e.g. an item read back from a dictionary. */
export const runtimeView = (object: VbaObject): object => views.get(object) ?? object;

export const runtimeObject = (target: unknown): RuntimeObject | undefined =>
	typeof target === 'object' && target !== null ? objects.get(target) : undefined;

function sync<T>(result: MaybePromise<T>): T {
	if (result instanceof Promise) {
		result.catch(() => undefined);
		return notSupported('Asynchronous members in translated code');
	}
	return result;
}

/** Keep the argument's name until the receiving object's parameter list is known. */
export class NamedArgument {
	constructor(
		readonly name: string,
		readonly value: unknown,
	) {}
}

export const namedArg = (name: string, value: unknown): unknown => new NamedArgument(name, value);

/** Place named arguments after each expression has run, retaining any positional Ref cells. */
export function orderedArgs<const T extends readonly string[]>(
	names: T,
	...args: unknown[]
): { [K in keyof T]: Variant } {
	const positions = new Map(names.map((name, i) => [name.toLowerCase(), i]));
	const placed: unknown[] = [];
	let next = 0;
	for (const arg of args) {
		if (arg instanceof NamedArgument) {
			const i = positions.get(arg.name.toLowerCase());
			if (i === undefined) throw new VbaRuntimeError(448);
			placed[i] = arg.value;
		} else placed[next++] = arg;
	}
	return placed as { [K in keyof T]: Variant };
}

/** A statically bound call evaluates its arguments in parameter order. Keep the
 * supplied names in source order, then evaluate each argument exactly once. */
export function boundArgs<const T extends readonly string[]>(
	names: T,
	...args: unknown[]
): { [K in keyof T]: Variant } {
	const placed = orderedArgs(names, ...args);
	return placed.map((get) => (get === undefined ? undefined : get())) as {
		[K in keyof T]: Variant;
	};
}

export function splitArguments(args: readonly unknown[], codec: ElementCodec) {
	const positional: Value[] = [];
	const named = new Map<string, Value>();
	for (const arg of args) {
		if (arg instanceof NamedArgument) named.set(arg.name.toLowerCase(), codec.toValue(arg.value));
		else positional.push(codec.toValue(arg));
	}
	return { positional, named };
}

export class RuntimeObject {
	constructor(
		readonly object: VbaObject,
		protected readonly codec: ElementCodec,
		protected readonly wrapResults: boolean,
	) {}

	/** Regex matches and memory file objects return nested objects of their own. */
	protected result(value: Value): unknown {
		if (this.wrapResults && value.vt === 9 && value.v)
			return wrapRuntimeObject(value.v, this.codec, true);
		return this.codec.fromVariant(value);
	}

	invoke(access: 'call' | 'get', name: string, args: readonly unknown[]): unknown {
		const { positional, named } = splitArguments(args, this.codec);
		return this.result(sync(this.object[access](name, positional, named)));
	}

	store(access: 'let' | 'set', name: string, args: readonly unknown[], value: unknown): void {
		const indices = args.map(this.codec.toValue);
		const v = this.codec.toValue(value);
		if (access === 'let') return sync(this.object.let(name, indices, v));
		if (v.vt !== 9) throw new VbaRuntimeError(424);
		return sync(this.object.set(name, indices, v));
	}

	each(): Iterable<unknown> {
		const items = enumerateObject(this.object);
		if (!(Symbol.iterator in items))
			return notSupported('Asynchronous enumeration in translated code');
		const decode = (item: Value) => this.result(item);
		return {
			*[Symbol.iterator]() {
				for (const item of items) yield decode(item);
			},
		};
	}
}

export function wrapRuntimeObject(object: VbaObject, codec: ElementCodec, regex: boolean): object {
	const existing = views.get(object);
	if (existing) return existing;
	const bridge = new RuntimeObject(object, codec, regex);
	const proxy = new Proxy(Object.create(null) as object, {
		get(_target, key) {
			// A Promise asks what it resolves to for `then`.
			return typeof key === 'string' && key !== 'then' ? bridge.invoke('get', key, []) : undefined;
		},
		set(_target, key, value) {
			if (typeof key !== 'string') return false;
			bridge.store('let', key, [], value);
			return true;
		},
	});
	objects.set(proxy, bridge);
	views.set(object, proxy);
	return proxy;
}
