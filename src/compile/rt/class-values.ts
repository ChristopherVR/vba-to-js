// The compiled class instances that object values hold: what a Set to a typed place accepts, and
// what `TypeOf` tests.
import {
	typeIs,
	VbaRuntimeError,
	type ClassFacts,
	type Value,
	type VbaObject,
} from 'vba-interpreter/runtime';
import { ClassInstance, type CompiledClass } from './classes';

/** The compiled class instance an object value holds (424 for a non-object, 91 for Nothing). */
export function instanceOf(v: Value): ClassInstance {
	if (v.vt !== 9) throw new VbaRuntimeError(424);
	if (v.v === null) throw new VbaRuntimeError(91);
	if (!(v.v instanceof ClassInstance)) throw new VbaRuntimeError(430);
	return v.v;
}

/** What `TypeOf` needs to know of a compiled class instance (null for a host object). */
export function classFacts(o: VbaObject): ClassFacts | null {
	if (!(o instanceof ClassInstance)) return null;
	const opts = o.cls.options;
	const list = opts.implementsList ?? [];
	return { name: opts.name, implements: opts.form ? [...list, 'UserForm'] : list };
}

/** What a late-bound call gives an object parameter: error 13 for a value that is no object. */
export function putObject(v: Value, className?: string): Value {
	if (v.vt !== 9) throw new VbaRuntimeError(13);
	return setv(v, className);
}

/** `setv` for the elements of an array or a field of a record declared as `className`. */
export function ofClass(className: string): (v: Value) => Value {
	// Most stores are of one class: the last one accepted is known by its `cls` alone.
	let known: CompiledClass | null = null;
	return (v) => {
		const { v: o } = v as { readonly v?: Partial<ClassInstance> | null };
		if (o?.cls === known) return v;
		setv(v, className);
		if (o instanceof ClassInstance) known = o.cls;
		return v;
	};
}

/**
 * The object a Set stores. A place declared as a class of the project (`className`) takes its
 * instances and those of a class that implements it, and a Collection takes a Collection; anything
 * else is error 13. So is a value that is no object for a place declared a Variant (`variant`), which
 * is error 424 elsewhere.
 */
export function setv(v: Value, className?: string, variant = false): Value {
	if (v.vt !== 9) throw new VbaRuntimeError(variant ? 13 : 424);
	if (className === undefined || v.v === null || typeIs(v, className, classFacts)) return v;
	// Office names a RegExp object after its interface (IRegExp2).
	if (/^(vbscript_regexp_55\.)?regexp$/i.test(className) && /^iregexp2?$/i.test(v.v.typeName()))
		return v;
	throw new VbaRuntimeError(13);
}

/**
 * Whether a For Each variable declared as an object is Nothing once it has refused `v` (`$.eachBad`):
 * one of a class (`className`) keeps what it has when `v` is no object at all.
 */
export function eachBad(v: Value, className?: string): boolean {
	if (v.vt !== 9) return className === undefined;
	try {
		setv(v, className);
		return false;
	} catch {
		return true;
	}
}
