// The compiled class instances that object values hold: what a Set to a typed place accepts, and
// what `TypeOf` tests.
import {
	typeIs,
	VbaRuntimeError,
	type ClassFacts,
	type Value,
	type VbaObject,
} from 'vba-interpreter/runtime';
import { ClassInstance } from './classes';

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

/** What an object parameter takes, or a ByRef Variant one stores: error 13 for no object, 91 for Empty. */
export function putObject(v: Value, className?: string): Value {
	if (v.vt !== 9) throw new VbaRuntimeError(v.vt === 0 ? 91 : 13);
	return setv(v, className);
}

/**
 * The object a Set stores. A place declared as a class of the project (`className`) takes its
 * instances and those of a class that implements it, and a Collection takes a Collection; anything
 * else is error 13.
 */
export function setv(v: Value, className?: string): Value {
	if (v.vt !== 9) throw new VbaRuntimeError(424);
	if (className === undefined || v.v === null || typeIs(v, className, classFacts)) return v;
	// Office names a RegExp object after its interface (IRegExp2).
	if (/^(vbscript_regexp_55\.)?regexp$/i.test(className) && /^iregexp2?$/i.test(v.v.typeName()))
		return v;
	throw new VbaRuntimeError(13);
}
