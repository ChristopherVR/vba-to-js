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
import { isLateTarget } from './late-target';
import { settleMember } from './library-arguments';
import { whileAllHeld } from './holding';
import { isP } from './promise';

/** Whether `o` is the runtime's Collection. */
export const isCollection = (o: VbaObject): boolean =>
	isCountingStore(o) && o.typeName() === 'Collection';

/** Reads an item of a Collection, an object given as its index through its default member. */
function itemOf(
	o: VbaObject,
	name: string,
	args: readonly Value[],
	awaits: Awaits,
): MaybePromise<Value> {
	const given = settleMember(o, name, args, undefined, awaits);
	return isP(given) ? given.then((a) => o.get(name, a.args)) : o.get(name, given.args);
}

/** Gives `value` to the object an item of a Collection is; any other item raises `refused`. */
export function letItem(
	o: VbaObject,
	name: string,
	args: readonly Value[],
	value: Value,
	lets: Lets,
	refused: 424 | 451,
): MaybePromise<void> {
	const store = (item: Value): MaybePromise<void> => {
		if (item.vt !== 9) throw new VbaRuntimeError(refused);
		return lets.ldef(item, value);
	};
	const item = itemOf(o, name, args, lets.awaits);
	return isP(item) ? item.then(store) : store(item);
}

/** How a Collection was reached, when it is not declared as one: as Object (1), in a Variant (2). */
export type Reach = 1 | 2;

/** Whether `o.name(...)` names an item of a Collection. */
export const ownsItems = (o: VbaObject, name: string): boolean =>
	isCollection(o) && /^(?:item)?$/i.test(name);

/** `o(i) = value` on a Collection reached so: only an object among its items takes the value. */
export function storeItem(
	o: VbaObject,
	args: readonly Value[],
	value: Value,
	lets: Lets,
	reach: Reach,
): MaybePromise<void> {
	if (reach === 2) throw new VbaRuntimeError(438);
	const store = (item: Value): MaybePromise<void> => {
		if (item.vt !== 9) throw new VbaRuntimeError(451);
		if (item.v === null) throw new VbaRuntimeError(438);
		return lets.ldef(item, value);
	};
	const item = itemOf(o, 'Item', args, lets.awaits);
	return isP(item) ? item.then(store) : store(item);
}

/** `Set c(i) = o` on a Collection: its Item cannot be set (424), once it is found (9 or 5). */
export function refuseSet(
	o: VbaObject,
	name: string,
	args: readonly Value[],
	awaits: Awaits,
): MaybePromise<never> {
	const refuse = (): never => {
		throw new VbaRuntimeError(424);
	};
	if (!/^(?:item)?$/i.test(name)) throw new VbaRuntimeError(438);
	const item = itemOf(o, name, args, awaits);
	return isP(item) ? item.then(refuse) : refuse();
}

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
		// Only a Collection's items take a value: Count and its methods are no properties to set.
		if (isCollection(o) && /^count$/i.test(name)) throw new VbaRuntimeError(438);
		if (isCollection(o) && /^(?:item)?$/i.test(name) && args.length > 0 && !named) {
			if (args.length > 1) throw new VbaRuntimeError(450);
			// Item is read-only: an object it gives takes the value, and for any other item error 424.
			return letItem(o, name, args, value, this, 424);
		}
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
