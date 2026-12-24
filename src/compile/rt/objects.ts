// Member access on objects for generated code: `obj.Name`, `obj.Method args`, `obj(args)` and
// default members, through the host object protocol. Results may be Promises (a host behind a
// Worker); asynchronous generated code awaits them with `isP`, synchronous code never reaches
// here (lowering keeps object access out of procedures it compiles as synchronous).
import {
	elemRef,
	escape,
	isCountingStore,
	letInto,
	letMember,
	letPlaceOf,
	resolveDefaultMaybe,
	VbaRuntimeError,
	type Awaits,
	type MaybePromise,
	type NamedArgs,
	type Value,
	type VbaObject,
	type VObj,
} from 'vba-interpreter/runtime';
import { settleArguments, settleMember } from './library-arguments';
import type { LateArg, LateNamed } from './late-arg';
import { isLateTarget } from './late-target';
import { isCollection, ownsItems, refuseSet, storeItem, type Lets, type Reach } from './let';
import { whileAllHeld } from './holding';
import { hostValue, objectsOf, withValues } from './host-arguments';
import { heldBy } from './pins';
import { isP, sy } from './promise';

/** The object a value refers to: error 424 for a non-object, 91 for Nothing. */
export function objectOf(v: Value): VbaObject {
	if (v.vt !== 9) throw new VbaRuntimeError(424);
	if (v.v === null) throw new VbaRuntimeError(91);
	return v.v;
}

/** A value a host keeps, or gives from what it keeps: nothing in it is terminated behind its back. */
function kept(v: Value): Value {
	escape(v);
	return v;
}

/** A store that counts its references (a Dictionary) holds the object counted. */
export function setMember(
	target: VbaObject,
	name: string,
	args: readonly Value[],
	value: VObj,
	named?: NamedArgs,
): MaybePromise<void> {
	if (!isLateTarget(target) && !isCountingStore(target)) escape(value);
	return named ? target.set(name, args, value, named) : target.set(name, args, value);
}

/** True for a Promise (or any thenable), without naming a global. */
export { isP, sy };

/** Only project classes see references. A document's host follows the same protocol as
 * any other host, including for objects passed by name. */
export function invokeHost(
	target: VbaObject,
	kind: 'get' | 'call',
	name: string,
	args: readonly LateArg[],
	nm: LateNamed | undefined,
	facts: HostFacts,
): MaybePromise<Value> {
	const waits = objectsOf(args);
	if (waits) return waits.then(() => invokeHost(target, kind, name, args, nm, facts));
	const counts = isCountingStore(target);
	const read = (a: LateArg): Value => {
		const value = hostValue(a);
		return counts ? value : kept(value);
	};
	const values = args.map(read);
	const named: NamedArgs | undefined = nm
		? new Map(Array.from(nm, ([key, value]) => [key, read(value)]))
		: undefined;
	return ownCall(target, kind, name, values, named, facts);
}

/** What a call to a host needs to know of the program. */
export interface HostFacts {
	/** The program counts object references. */
	readonly counting: boolean;
	/** Sees each Promise of a host the runtime waits on itself. */
	readonly awaits: Awaits;
	readonly lets: Lets;
}

/**
 * Calls a member once the default members its arguments give the runtime's own objects are read.
 * Only a program that counts objects looks at what a host returns.
 */
export function ownCall(
	target: VbaObject,
	kind: 'get' | 'call',
	name: string,
	values: readonly Value[],
	named: NamedArgs | undefined,
	facts: HostFacts,
): MaybePromise<Value> {
	const given = settleMember(target, name, values, named, facts.awaits);
	const r = isP(given)
		? given.then((a) => target[kind](name, a.args, a.named))
		: target[kind](name, given.args, given.named);
	if (!facts.counting) return r;
	if (isP(r)) return r.then((v) => hosted(target, v));
	return hosted(target, r);
}

/** An array or a record a host returns may be its own. */
function hosted(target: VbaObject, v: Value): Value {
	return (v.vt === 8192 || v.vt === 36) && !isCountingStore(target) ? kept(v) : v;
}

/**
 * Uses an array element, once any object given as an index has its default member read: that code may
 * drop the array, the other indexes or the value to store, which `held` lists.
 */
export function indexed<T>(
	args: readonly Value[],
	ix: (a: Value) => number,
	use: (at: readonly number[]) => MaybePromise<T>,
	awaits: Awaits,
	...held: readonly Value[]
): MaybePromise<T> {
	const run = (list: readonly unknown[]) => use((list as readonly Value[]).map(ix));
	if (!args.some((a) => a.vt === 9)) return run(args);
	return whileAllHeld([...held, ...args], () => {
		const given = settleArguments('index', args, 0, awaits);
		return isP(given) ? given.then(run) : run(given);
	});
}

/** `obj.[_NewEnum]` on an enumerable host object (a Collection): an object that enumerates it. */
function enumerator(source: VbaObject): Value {
	const fail = (): never => {
		throw new VbaRuntimeError(438);
	};
	const e: VbaObject = {
		typeName: () => 'Unknown',
		get: fail,
		let: fail,
		set: fail,
		call: fail,
		enumerate: () => (source.enumerate as () => Iterable<Value> | AsyncIterable<Value>)(),
	};
	return { vt: 9, v: e };
}

/**
 * `object.name(args) = value`: a compiled class takes the value as it is, a host object its Let
 * value.
 */
export function letMemberOf(
	object: VbaObject,
	name: string,
	args: readonly LateArg[],
	value: Value,
	facts: HostFacts,
	named?: LateNamed,
): MaybePromise<void> {
	// The names belong to the member assigned, not to the default member of what it returns.
	const names = (target: VbaObject, key: string) =>
		target === object && key === name ? named : undefined;
	const store = () =>
		letMember<LateArg>(object, name, args, value, {
			let: (target, key, indices, rhs) =>
				isLateTarget(target)
					? target.storeMember('let', key, indices, rhs, names(target, key))
					: withValues(indices, names(target, key), (values, given) =>
							facts.lets.host(target, key, values, rhs, given),
						),
			get: (target, key, indices) => {
				if (!isLateTarget(target))
					return invokeHost(target, 'get', key, indices, names(target, key), facts);
				if (indices.length > 0 && target.storesResult(key)) throw new VbaRuntimeError(451);
				return target.invoke('get', key, indices, names(target, key));
			},
			awaits: facts.awaits,
		});
	if (value.vt !== 9 || !facts.counting) return store();
	// The default member of the value may drop the object and what its member is given.
	return whileAllHeld([{ vt: 9, v: object }, value, ...args.map(heldBy)], store);
}

export class ObjectAccess {
	constructor(private readonly facts: HostFacts) {}

	/** `obj.name(args)` read as a value. */
	readonly mget = (
		o: Value,
		name: string,
		args: readonly LateArg[],
		nm?: LateNamed,
	): MaybePromise<Value> => this.invoke('get', o, name, args, nm);

	/** `obj.name args` as a statement. */
	readonly mcall = (
		o: Value,
		name: string,
		args: readonly LateArg[],
		nm?: LateNamed,
	): MaybePromise<Value> => this.invoke('call', o, name, args, nm);

	/** Compiled classes receive references (ByRef works); host objects receive values. */
	private invoke(
		kind: 'get' | 'call',
		o: Value,
		name: string,
		args: readonly LateArg[],
		nm?: LateNamed,
	): MaybePromise<Value> {
		const target = objectOf(o);
		if (isLateTarget(target)) return target.invoke(kind, name, args, nm);
		if (name.toLowerCase() === '_newenum' && target.enumerate) return enumerator(target);
		return invokeHost(target, kind, name, args, nm, this.facts);
	}

	/** `obj.name(args) = value`: a compiled class takes the value as it is, a host its Let value. */
	readonly mlet = (
		o: Value,
		name: string,
		args: readonly LateArg[],
		value: Value,
		named?: LateNamed,
		reach?: Reach,
	): MaybePromise<void> => {
		const target = objectOf(o);
		if (reach && args.length === 1 && !named && ownsItems(target, name))
			return withValues(args, named, (given) =>
				storeItem(target, given, value, this.facts.lets, reach),
			);
		return letMemberOf(target, name, args, value, this.facts, named);
	};

	/** `Set obj.name(args) = value`. */
	readonly mset = (
		o: Value,
		name: string,
		args: readonly LateArg[],
		value: Value,
		named?: LateNamed,
		reach?: Reach,
	): MaybePromise<void> => {
		// The object and its member are found before the value is seen to be no object.
		const target = objectOf(o);
		return isLateTarget(target)
			? target.storeMember('set', name, args, value, named)
			: withValues(args, named, (values, names) => {
					if (value.vt !== 9) throw new VbaRuntimeError(424);
					if (reach && args.length > 0 && ownsItems(target, name)) throw new VbaRuntimeError(438);
					return isCollection(target)
						? refuseSet(target, name, values, this.facts.awaits)
						: setMember(target, name, values, value, names);
				});
	};

	/**
	 * `v(args)` where `v` is a Variant: an array element, or the default member of an object.
	 * Anything else is a type mismatch.
	 */
	readonly idx = (
		v: Value,
		args: readonly Value[],
		ix: (a: Value) => number,
		named?: LateNamed,
	): MaybePromise<Value> => {
		if (v.vt === 9) {
			const target = objectOf(v);
			if (named) return this.mget(v, '', args, named);
			return isLateTarget(target)
				? target.get('', args)
				: ownCall(target, 'get', '', args, undefined, this.facts);
		}
		if (v.vt === 8192) return indexed(args, ix, (at) => v.v.get(at), this.facts.awaits, v);
		throw new VbaRuntimeError(13);
	};

	/** `v(args) = value` for a Variant: an array element's Let or the default member's Let. */
	readonly idxLet = (
		v: Value,
		args: readonly Value[],
		value: Value,
		ix: (a: Value) => number,
		basic = false,
		named?: LateNamed,
		reach?: Reach,
	): MaybePromise<void> => {
		if (named && v.vt === 9) return this.mlet(v, '', args, value, named);
		if (v.vt === 8192) {
			const a = v.v;
			const { lets } = this.facts;
			return indexed(
				args,
				ix,
				(indices) => {
					// Only array storage permits implicit object assignment. A default
					// property below still receives a Let, even in plain Basic.
					if (basic && (a.elemVt === 9 || a.elemVt === 12)) {
						if (a.elemVt === 9 && value.vt !== 9) throw new VbaRuntimeError(424);
						return a.set(indices, value);
					}
					return letInto(elemRef(a, indices), letPlaceOf(a.elemVt), value, lets.port);
				},
				this.facts.awaits,
				v,
				value,
			);
		}
		if (v.vt === 9) return this.mlet(v, '', args, value, undefined, reach);
		throw new VbaRuntimeError(13);
	};

	/**
	 * `Set v(args) = value` for a Variant: an array element store, or the default member's Set (a
	 * Dictionary's `Item`).
	 */
	readonly idxSet = (
		v: Value,
		args: readonly Value[],
		value: Value,
		ix: (a: Value) => number,
		named?: LateNamed,
		reach?: Reach,
	): MaybePromise<void> => {
		if (value.vt !== 9) {
			if (v.vt === 9) objectOf(v);
			throw new VbaRuntimeError(424);
		}
		if (named && v.vt === 9) return this.mset(v, '', args, value, named);
		if (v.vt === 8192)
			return indexed(args, ix, (at) => v.v.set(at, value), this.facts.awaits, v, value);
		if (v.vt === 9) {
			const target = objectOf(v);
			if (reach && ownsItems(target, '')) throw new VbaRuntimeError(438);
			return isCollection(target)
				? refuseSet(target, '', args, this.facts.awaits)
				: setMember(target, '', args, value);
		}
		throw new VbaRuntimeError(13);
	};

	/** The same for a Variant an arithmetic or logical operator is given: Nothing is no number. */
	readonly dvn = (v: Value): MaybePromise<Value> => {
		if (v.vt === 9 && v.v === null) throw new VbaRuntimeError(13);
		return this.dv(v);
	};

	/** The simple value of an operand: an object's default member (possibly asynchronous). */
	readonly dv = (v: Value): MaybePromise<Value> =>
		v.vt === 9 ? resolveDefaultMaybe(v, 0, this.facts.awaits) : v;
}
