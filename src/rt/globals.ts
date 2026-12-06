// Names generated code cannot bind statically: the host's global objects (`Application`,
// `ThisWorkbook`), members of the `globalObject` used as unqualified names (`Range("A1")`), and
// unqualified names inside a document module, which resolve on the host object it extends first.
import {
	VbaRuntimeError,
	vObj,
	type MaybePromise,
	type NamedArgs,
	type Value,
	type VbaObject,
} from 'vba-interpreter/runtime';
import { isP } from './objects';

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
		this.target(name).let(name, args, value);

	/** `TypeOf v Is name`: a project class (or an interface it implements) or a host type name. */
	readonly typeIs = (v: Value, name: string, isClass: (o: VbaObject, name: string) => boolean): boolean => {
		if (v.vt !== 9) throw new VbaRuntimeError(424);
		if (v.v === null) return false;
		if (name.toLowerCase() === 'object') return true;
		return isClass(v.v, name) || v.v.typeName().toLowerCase() === name.split('.').pop()?.toLowerCase();
	};

	/**
	 * A name declared nowhere, read at run time: a member of the document module's host object
	 * (`me`, in a document module), then of the global object; when both answer 438 the implicit
	 * local `fallback` is read, or error 438 is raised (Option Explicit).
	 */
	readonly dyn = (
		me: VbaObject | null,
		name: string,
		args: readonly Value[],
		fallback: (() => Value) | null,
		call: boolean,
	): MaybePromise<Value> => {
		const onGlobal = (): MaybePromise<Value> =>
			this.orFallback(
				() => (call ? this.gcall(name, args) : this.gget(name, args)),
				fallback,
			);
		if (!me) return onGlobal();
		return this.orGlobal(() => (call ? me.call(name, args) : me.get(name, args)), onGlobal);
	};

	/** A dynamic name assigned: the host members first, then the implicit local `fallback`. */
	readonly dynLet = (
		me: VbaObject | null,
		name: string,
		args: readonly Value[],
		value: Value,
		fallback: ((v: Value) => void) | null,
	): MaybePromise<void> => {
		const onGlobal = (): MaybePromise<void> =>
			this.orFallback(
				() => this.glet(name, args, value),
				fallback ? () => fallback(value) : null,
			);
		if (!me) return onGlobal();
		return this.orGlobal(() => me.let(name, args, value), onGlobal);
	};

	private orFallback<T>(first: () => MaybePromise<T>, fallback: (() => T) | null): MaybePromise<T> {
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
