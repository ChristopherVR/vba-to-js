// Let assignment for generated code ([MS-VBAL] 5.4.3.8), on the runtime's shared rules
// (`vba-interpreter/runtime` let-member): a place not declared as an object stores an object's
// default member read once (a Variant) or its simple value (any other type), a place declared as
// an object assigns its object's default member with the right-hand side as it is, a compiled
// class's Property Let receives the right-hand side as it is, and a host's Let receives what a
// variable would store.
import {
	escape,
	hostLet,
	isCountingStore,
	letDefault,
	letValue,
	VbaRuntimeError,
	type Awaits,
	type LetPort,
	type MaybePromise,
	type NamedArgs,
	type Value,
	type VbaObject,
} from 'vba-interpreter/runtime';
import { isLateTarget } from './adapt';
import { whileAllHeld } from './holding';
import { isP } from './promise';

/** `Let` for one program: `awaits` sees each host Promise the runtime waits on itself. */
export class Lets {
	/**
	 * Members as a Let reaches them: compiled class instances take the value as it is, host objects
	 * what a variable would store; a host that does not count its references keeps what it is given,
	 * so it is never terminated behind the host's back.
	 */
	readonly port: LetPort<Value>;

	constructor(readonly awaits: Awaits) {
		this.port = {
			let: (o, name, args, value) =>
				isLateTarget(o) ? o.let(name, args, value) : this.host(o, name, args, value),
			get: (o, name, args) => o.get(name, args),
			awaits,
		};
	}

	/** `o.name(args) = value` on a host's object. */
	host(
		o: VbaObject,
		name: string,
		args: readonly Value[],
		value: Value,
		named?: NamedArgs,
	): MaybePromise<void> {
		const keep = isCountingStore(o) ? undefined : escape;
		return hostLet(o, name, args, value, keep, named, this.awaits);
	}

	/** What a Variant place stores (`$.lv`): an object's default member read once. */
	readonly lv = (v: Value): MaybePromise<Value> => {
		const r = letValue(v);
		return isP(r) ? this.awaits(r) : r;
	};

	/** `x = value` where `x` is declared as an object (`$.ldef`): its object's default member. */
	readonly ldef = (target: Value, value: Value): MaybePromise<void> =>
		value.vt === 9
			? whileAllHeld([target], () => letDefault(target, value, this.port))
			: letDefault(target, value, this.port);

	/**
	 * `F = value` for a function or a property without a Let (`$.ldefR`): its result's default member.
	 * A function's result that is no object takes nothing; a property's raises error 451.
	 */
	readonly ldefR = (result: Value, value: Value, property?: boolean): MaybePromise<void> => {
		if (result.vt === 9) return this.ldef(result, value);
		if (property) throw new VbaRuntimeError(451);
	};
}
