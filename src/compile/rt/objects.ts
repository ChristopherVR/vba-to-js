// Member access on objects for generated code: `obj.Name`, `obj.Method args`, `obj(args)` and
// default members, through the host object protocol. Results may be Promises (a host behind a
// Worker); asynchronous generated code awaits them with `isP`, synchronous code never reaches
// here (lowering keeps object access out of procedures it compiles as synchronous).
import {
	elemRef,
	escape,
	hostLet,
	isCountingStore,
	letInto,
	letMember,
	letPlaceOf,
	resolveDefaultMaybe,
	MISSING,
	VbaRuntimeError,
	type MaybePromise,
	type NamedArgs,
	type Ref,
	type Value,
	type VbaObject,
	type VObj,
} from 'vba-interpreter/runtime';
import { settleArguments, settleMember } from './library-arguments';
import { isLateTarget, isRef, type LateArg, type LateNamed } from './adapt';
import { letPort } from './let';
import { isP } from './promise';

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
export { isP };

/** A host observes a named argument at evaluation time, even when a later argument writes
 * the variable. A project member instead receives its live reference. */
class NamedRef implements Ref {
	readonly snapshot: Value;
	constructor(private readonly place: Ref) {
		this.snapshot = place.get();
	}
	get(): Value {
		return this.place.get();
	}
	set(value: Value): void {
		this.place.set(value);
	}
}
export const namedRef = (place: Ref): Ref => new NamedRef(place);
export const hostValue = (a: LateArg): Value =>
	a instanceof NamedRef ? a.snapshot : isRef(a) ? a.get() : a;

/** Named arguments as a host object receives them: values. */
const hostNamed = (named: LateNamed | undefined): NamedArgs | undefined =>
	named && new Map(Array.from(named, ([key, a]) => [key, hostValue(a)]));

/** Named arguments from parallel lists (names are lower-cased, as the protocol expects). */
export function named(names: readonly string[], values: readonly LateArg[]): LateNamed {
	const map = new Map<string, LateArg>();
	names.forEach((n, i) => map.set(n.toLowerCase(), values[i] ?? MISSING));
	return map;
}

/** Only project classes see references. A document's host follows the same protocol as
 * any other host, including for objects passed by name. */
export function invokeHost(
	target: VbaObject,
	kind: 'get' | 'call',
	name: string,
	args: readonly LateArg[],
	nm: LateNamed | undefined,
	counting: boolean,
): MaybePromise<Value> {
	const counts = isCountingStore(target);
	const read = (a: LateArg): Value => {
		const value = hostValue(a);
		return counts ? value : kept(value);
	};
	const values = args.map(read);
	const named: NamedArgs | undefined = nm
		? new Map(Array.from(nm, ([key, value]) => [key, read(value)]))
		: undefined;
	return ownCall(target, kind, name, values, named, counting);
}

/**
 * Calls a member once the default members its arguments give the runtime's own objects are read.
 * Only a program that counts objects (`counting`) looks at what a host returns.
 */
export function ownCall(
	target: VbaObject,
	kind: 'get' | 'call',
	name: string,
	values: readonly Value[],
	named: NamedArgs | undefined,
	counting: boolean,
): MaybePromise<Value> {
	const given = settleMember(target, name, values, named);
	const r = isP(given)
		? given.then((a) => target[kind](name, a.args, a.named))
		: target[kind](name, given.args, given.named);
	if (!counting) return r;
	if (isP(r)) return r.then((v) => hosted(target, v));
	return hosted(target, r);
}

/** An array or a record a host returns may be its own. */
function hosted(target: VbaObject, v: Value): Value {
	return (v.vt === 8192 || v.vt === 36) && !isCountingStore(target) ? kept(v) : v;
}

/** Uses an array element, once any object given as an index has its default member read. */
export function indexed<T>(
	args: readonly Value[],
	ix: (a: Value) => number,
	use: (at: readonly number[]) => MaybePromise<T>,
): MaybePromise<T> {
	const given = settleArguments('index', args);
	const run = (list: readonly unknown[]) => use((list as readonly Value[]).map(ix));
	return isP(given) ? given.then(run) : run(given);
}

/** A result a synchronous procedure needs now: a Promise means a host answered late (error 51). */
export function sy<T>(x: MaybePromise<T>): T {
	if (isP(x)) {
		x.catch(() => undefined);
		throw new VbaRuntimeError(51, 'A host object answered asynchronously in synchronous code');
	}
	return x;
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
	named?: LateNamed,
): MaybePromise<void> {
	// The names belong to the member assigned, not to the default member of what it returns.
	const names = (target: VbaObject, key: string) =>
		target === object && key === name ? named : undefined;
	return letMember<LateArg>(object, name, args, value, {
		let: (target, key, indices, rhs) =>
			isLateTarget(target)
				? target.storeMember('let', key, indices, rhs, names(target, key))
				: hostLet(
						target,
						key,
						indices.map(hostValue),
						rhs,
						isCountingStore(target) ? undefined : escape,
						hostNamed(names(target, key)),
					),
		get: (target, key, indices) =>
			isLateTarget(target)
				? target.invoke('get', key, indices, names(target, key))
				: invokeHost(target, 'get', key, indices, names(target, key), true),
	});
}

export class ObjectAccess {
	/** `counting`: the program counts object references. */
	constructor(private readonly counting: boolean) {}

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
		return invokeHost(target, kind, name, args, nm, this.counting);
	}

	/** `obj.name(args) = value`: a compiled class takes the value as it is, a host its Let value. */
	readonly mlet = (
		o: Value,
		name: string,
		args: readonly LateArg[],
		value: Value,
		named?: LateNamed,
	): MaybePromise<void> => {
		return letMemberOf(objectOf(o), name, args, value, named);
	};

	/** `Set obj.name(args) = value`. */
	readonly mset = (
		o: Value,
		name: string,
		args: readonly LateArg[],
		value: Value,
		named?: LateNamed,
	): MaybePromise<void> => {
		if (value.vt !== 9) throw new VbaRuntimeError(424);
		const target = objectOf(o);
		return isLateTarget(target)
			? target.storeMember('set', name, args, value, named)
			: setMember(target, name, args.map(hostValue), value, hostNamed(named));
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
				: ownCall(target, 'get', '', args, undefined, this.counting);
		}
		if (v.vt === 8192) return indexed(args, ix, (at) => v.v.get(at));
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
	): MaybePromise<void> => {
		if (named && v.vt === 9) return this.mlet(v, '', args, value, named);
		if (v.vt === 8192) {
			const a = v.v;
			return indexed(args, ix, (indices) => {
				// Only array storage permits implicit object assignment. A default
				// property below still receives a Let, even in plain Basic.
				if (basic && (a.elemVt === 9 || a.elemVt === 12)) {
					if (a.elemVt === 9 && value.vt !== 9) throw new VbaRuntimeError(424);
					return a.set(indices, value);
				}
				return letInto(elemRef(a, indices), letPlaceOf(a.elemVt), value, letPort);
			});
		}
		if (v.vt === 9) return letMember(objectOf(v), '', args, value, letPort);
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
	): MaybePromise<void> => {
		if (value.vt !== 9) throw new VbaRuntimeError(424);
		if (named && v.vt === 9) return this.mset(v, '', args, value, named);
		if (v.vt === 8192) return indexed(args, ix, (at) => v.v.set(at, value));
		if (v.vt === 9) return setMember(objectOf(v), '', args, value);
		throw new VbaRuntimeError(13);
	};

	/** The simple value of an operand: an object's default member (possibly asynchronous). */
	readonly dv = (v: Value): MaybePromise<Value> => (v.vt === 9 ? resolveDefaultMaybe(v) : v);
}
