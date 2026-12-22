// Names generated code cannot bind statically: the host's global objects (`Application`,
// `ThisWorkbook`), members of the `globalObject` used as unqualified names (`Range("A1")`), and
// unqualified names inside a document module, which resolve on the host object it extends first.
import {
	letMember,
	letValue,
	VbaRuntimeError,
	vObj,
	type MaybePromise,
	type NamedArgs,
	type Value,
	type VbaObject,
} from 'vba-interpreter/runtime';
import { letPort } from './let';
import { positional, setMember } from './objects';
import { isP } from './promise';

/** Error 438 from the global object means the name is not one of its members. */
const isMissingMember = (e: unknown): boolean => e instanceof VbaRuntimeError && e.number === 438;

export class GlobalScope {
	private readonly byName = new Map<string, Value>();

	constructor(
		globals: Readonly<Record<string, VbaObject>>,
		private readonly globalObject: VbaObject | undefined,
	) {
		for (const [name, obj] of Object.entries(globals))
			this.byName.set(name.toLowerCase(), vObj(obj));
	}

	/** A host global object by name (`Application`): error 424 when the host supplies none. */
	readonly global = (name: string): Value => {
		const v = this.byName.get(name.toLowerCase());
		if (!v) throw new VbaRuntimeError(424, `Object required: ${name}`);
		return v;
	};

	/** An unqualified name read on the global object (`ActiveSheet`, `Range("A1")`). */
	readonly gget = (name: string, args: readonly Value[], named?: NamedArgs): MaybePromise<Value> =>
		this.target(name).get(name, args, named);

	/** An unqualified procedure call on the global object (`Calculate`). */
	readonly gcall = (name: string, args: readonly Value[], named?: NamedArgs): MaybePromise<Value> =>
		this.target(name).call(name, args, named);

	readonly glet = (name: string, args: readonly Value[], value: Value): MaybePromise<void> =>
		letMember(this.target(name), name, args, value, letPort);

	/**
	 * A name declared nowhere, read at run time: a member of the document module's host object
	 * (`me`, in a document module), then of the global object; when both answer 438 the implicit
	 * local `fallback` is read, or error 438 is raised (Option Explicit).
	 */
	readonly dyn = (
		me: VbaObject | null,
		name: string,
		args: readonly Value[],
		fallback: ((args: readonly Value[], named?: NamedArgs) => MaybePromise<Value>) | null,
		call: boolean,
		named?: NamedArgs,
	): MaybePromise<Value> => {
		const onGlobal = (): MaybePromise<Value> =>
			this.orFallback(
				() => (call ? this.gcall(name, args, named) : this.gget(name, args, named)),
				fallback && (() => fallback(args, named)),
			);
		if (!me) return onGlobal();
		return this.orGlobal(
			() => (call ? me.call(name, args, named) : me.get(name, args, named)),
			onGlobal,
		);
	};

	/**
	 * A dynamic name assigned: the host members first, then the implicit local `fallback` (a
	 * Variant, which stores an object's default member read once).
	 */
	readonly dynLet = (
		me: VbaObject | null,
		name: string,
		args: readonly Value[],
		value: Value,
		fallback: ((v: Value, args: readonly Value[], named?: NamedArgs) => MaybePromise<void>) | null,
		access: 'let' | 'set' | 'basic' = 'let',
		named?: NamedArgs,
	): MaybePromise<void> => {
		const set = access !== 'let' && value.vt === 9;
		if (named) {
			// The host protocol cannot store by name, so only an object the local holds can.
			if (fallback) return fallback(value, args, named);
			positional(args, named);
		}
		const store = (object: VbaObject) =>
			set ? setMember(object, name, args, value) : letMember(object, name, args, value, letPort);
		const local = fallback
			? (): MaybePromise<void> => {
					if (set || args.length > 0) return fallback(value, args);
					const v = letValue(value);
					return isP(v) ? v.then((val) => fallback(val, args)) : fallback(v, args);
				}
			: null;
		const onGlobal = (): MaybePromise<void> =>
			this.orFallback(() => store(this.target(name)), local);
		if (!me) return onGlobal();
		return this.orGlobal(() => store(me), onGlobal);
	};

	private orFallback<T>(
		first: () => MaybePromise<T>,
		fallback: (() => MaybePromise<T>) | null,
	): MaybePromise<T> {
		if (!this.globalObject) {
			if (fallback) return fallback();
			throw new VbaRuntimeError(438);
		}
		let r: MaybePromise<T>;
		try {
			r = first();
		} catch (e) {
			if (isMissingMember(e) && fallback) return fallback();
			throw e;
		}
		if (!isP(r) || !fallback) return r;
		return r.catch((e: unknown) => {
			if (isMissingMember(e)) return fallback();
			throw e;
		});
	}

	private orGlobal<T>(
		first: () => MaybePromise<T>,
		second: () => MaybePromise<T>,
	): MaybePromise<T> {
		let r: MaybePromise<T>;
		try {
			r = first();
		} catch (e) {
			if (isMissingMember(e)) return second();
			throw e;
		}
		if (!isP(r)) return r;
		return r.catch((e: unknown) => {
			if (isMissingMember(e)) return second();
			throw e;
		});
	}

	private target(name: string): VbaObject {
		if (!this.globalObject) throw new VbaRuntimeError(35, `Sub or Function not defined: ${name}`);
		return this.globalObject;
	}
}
