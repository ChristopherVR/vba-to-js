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
	MISSING,
	VbaRuntimeError,
	type MaybePromise,
	type NamedArgs,
	type Value,
	type VbaObject,
	type VObj,
} from 'vba-interpreter/runtime';
import { isLateTarget, isRef, type LateArg } from './adapt';
import { letPort } from './let';
import { isP } from './promise';

/** The object a value refers to: error 424 for a non-object, 91 for Nothing. */
export function objectOf(v: Value): VbaObject {
	if (v.vt !== 9) throw new VbaRuntimeError(424);
	if (v.v === null) throw new VbaRuntimeError(91);
	return v.v;
}

/** An object stored where references are not counted: never terminated behind the holder. */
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
): MaybePromise<void> {
	if (!isLateTarget(target) && !isCountingStore(target)) escape(value);
	return target.set(name, args, value);
}

/** True for a Promise (or any thenable), without naming a global. */
export { isP };

/** Named arguments from parallel lists (names are lower-cased, as the protocol expects). */
export function named(names: readonly string[], values: readonly Value[]): NamedArgs {
	const map = new Map<string, Value>();
	names.forEach((n, i) => map.set(n.toLowerCase(), values[i] ?? MISSING));
	return map;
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

export class ObjectAccess {
	/** `obj.name(args)` read as a value. */
	readonly mget = (
		o: Value,
		name: string,
		args: readonly LateArg[],
		nm?: NamedArgs,
	): MaybePromise<Value> => this.invoke('get', o, name, args, nm);

	/** `obj.name args` as a statement. */
	readonly mcall = (
		o: Value,
		name: string,
		args: readonly LateArg[],
		nm?: NamedArgs,
	): MaybePromise<Value> => this.invoke('call', o, name, args, nm);

	/** Compiled classes receive references (ByRef works); host objects receive values. */
	private invoke(
		kind: 'get' | 'call',
		o: Value,
		name: string,
		args: readonly LateArg[],
		nm?: NamedArgs,
	): MaybePromise<Value> {
		const target = objectOf(o);
		if (isLateTarget(target)) return target.invoke(kind, name, args, nm);
		if (name.toLowerCase() === '_newenum' && target.enumerate) return enumerator(target);
		const values = args.map((a) => (isRef(a) ? a.get() : a));
		// A host keeps what it is given: those objects are never terminated behind its back, unless
		// it counts its references itself (a Collection).
		if (!isCountingStore(target)) for (const v of values) escape(v);
		return kind === 'get' ? target.get(name, values, nm) : target.call(name, values, nm);
	}

	/** `obj.name(args) = value`: a compiled class takes the value as it is, a host its Let value. */
	readonly mlet = (
		o: Value,
		name: string,
		args: readonly Value[],
		value: Value,
	): MaybePromise<void> => letMember(objectOf(o), name, args, value, letPort);

	/** `Set obj.name(args) = value`. */
	readonly mset = (
		o: Value,
		name: string,
		args: readonly Value[],
		value: Value,
	): MaybePromise<void> => {
		if (value.vt !== 9) throw new VbaRuntimeError(424);
		return setMember(objectOf(o), name, args, value);
	};

	/**
	 * `v(args)` where `v` is a Variant: an array element, or the default member of an object.
	 * Anything else is a type mismatch.
	 */
	readonly idx = (
		v: Value,
		args: readonly Value[],
		ix: (a: Value) => number,
	): MaybePromise<Value> => {
		if (v.vt === 8192) return v.v.get(args.map(ix));
		if (v.vt === 9) return objectOf(v).get('', args);
		throw new VbaRuntimeError(13);
	};

	/** `v(args) = value` for a Variant: an array element's Let or the default member's Let. */
	readonly idxLet = (
		v: Value,
		args: readonly Value[],
		value: Value,
		ix: (a: Value) => number,
		basic = false,
	): MaybePromise<void> => {
		if (v.vt === 8192) {
			const a = v.v;
			// Only array storage permits implicit object assignment. A default
			// property below still receives a Let, even in plain Basic.
			if (basic && (a.elemVt === 9 || a.elemVt === 12)) {
				if (a.elemVt === 9 && value.vt !== 9) throw new VbaRuntimeError(424);
				return a.set(args.map(ix), a.counting ? value : kept(value));
			}
			const at = elemRef(a, args.map(ix));
			// An array that does not count its references keeps what it is given.
			const place = a.counting ? at : { get: at.get, set: (x: Value) => at.set(kept(x)) };
			return letInto(place, letPlaceOf(a.elemVt), value, letPort);
		}
		if (v.vt === 9) return letMember(objectOf(v), '', args, value, letPort);
		throw new VbaRuntimeError(13);
	};

	/**
	 * `Set v(args) = value` for a Variant: an array element store, or the default member's Set (a
	 * Dictionary's `Item`). A store that counts its references holds the object counted.
	 */
	readonly idxSet = (
		v: Value,
		args: readonly Value[],
		value: Value,
		ix: (a: Value) => number,
	): MaybePromise<void> => {
		if (value.vt !== 9) throw new VbaRuntimeError(424);
		if (v.vt === 8192) {
			if (!v.v.counting) escape(value);
			return v.v.set(args.map(ix), value);
		}
		if (v.vt === 9) return setMember(objectOf(v), '', args, value);
		throw new VbaRuntimeError(13);
	};

	/** The simple value of an operand: an object's default member (possibly asynchronous). */
	readonly dv = (v: Value): MaybePromise<Value> => (v.vt === 9 ? resolveDefaultMaybe(v) : v);
}
