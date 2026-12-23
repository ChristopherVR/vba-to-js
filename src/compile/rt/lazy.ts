// Places declared As New ([MS-VBAL] 5.2.3.1): a variable, element or field without an object gets
// one when it is read. Code that can wait reads one through `ensure`, as its Class_Initialize may
// wait on a host; `get` cannot (error 51).
import type { MaybePromise, Ref, Value } from 'vba-interpreter/runtime';
import { isP } from './promise';

export interface LazyPlace extends Ref {
	/** What it holds, without making an object. */
	peek(): Value;
	/** Its object, made first when there is none. */
	ensure(): MaybePromise<Value>;
}

export const isLazy = (ref: Ref): ref is LazyPlace =>
	typeof (ref as Partial<LazyPlace>).ensure === 'function';

/** Reads a place, waiting for the object of one declared As New. */
export const readRef = (ref: Ref): MaybePromise<Value> => (isLazy(ref) ? ref.ensure() : ref.get());

const isEmpty = (v: Value): boolean => v.vt === 9 && v.v === null;

/** `ensure` of a place that has no object: another one stored while this one is made stays. */
export function ensured(place: LazyPlace, create: () => MaybePromise<Value>): MaybePromise<Value> {
	const keep = (o: Value): Value => {
		if (isEmpty(place.peek())) place.set(o);
		return place.peek();
	};
	const made = create();
	return isP(made) ? made.then(keep) : keep(made);
}
