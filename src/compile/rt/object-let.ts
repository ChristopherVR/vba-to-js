// What a value that is no object does to a place declared as an object when it is stored through a
// ByRef Variant: a Let there assigns the default member of the object the place holds, as
// `o = value` does (error 91 for Nothing, 438 for an object without one). A Set always gives an
// object, so the value alone tells the two apart.
import type { MaybePromise, Ref, Value } from 'vba-interpreter/runtime';
import { Lets } from './let';

/** A place that can be declared as an object: `set` cannot wait for a property that does. */
export interface PutPlace extends Ref {
	put(value: Value): MaybePromise<void>;
}

const plain = new Lets((p) => p);

/** Assigns `value` to the default member of the object `held`. */
export const letHeld = (held: Value, value: Value): MaybePromise<void> => plain.ldef(held, value);

/** Stores `value` through `ref`, waiting for a Property Let that does. */
export const putRef = (ref: Ref, value: Value): MaybePromise<void> =>
	typeof (ref as Partial<PutPlace>).put === 'function'
		? (ref as PutPlace).put(value)
		: ref.set(value);
