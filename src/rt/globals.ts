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

	/**
	 * An unqualified name inside a document module: a member of the host object it extends, else of
	 * the global object.
	 */
	readonly dget = (
		me: VbaObject,
		name: string,
		args: readonly Value[],
		named?: NamedArgs,
	): MaybePromise<Value> =>
		this.orGlobal(
			() => me.get(name, args, named),
			() => this.gget(name, args, named),
		);

	readonly dcall = (
		me: VbaObject,
		name: string,
		args: readonly Value[],
		named?: NamedArgs,
	): MaybePromise<Value> =>
		this.orGlobal(
			() => me.call(name, args, named),
			() => this.gcall(name, args, named),
		);

	private orGlobal<T>(
		first: () => MaybePromise<T>,
		second: () => MaybePromise<T>,
	): MaybePromise<T> {
		let r: MaybePromise<T>;
		try {
			r = first();
		} catch (e) {
			if (isMissingMember(e) && this.globalObject) return second();
			throw e;
		}
		if (!isP(r) || !this.globalObject) return r;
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
