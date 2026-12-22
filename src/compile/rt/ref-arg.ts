// ByRef arguments of a debug build whose static type does not say that they hold what the parameter
// takes (an element read from a Variant, an Object given for a class).
import { Cell, resolveDefaultMaybe, type MaybePromise, type Ref } from 'vba-interpreter/runtime';
import type { Adapter } from '../adapt';
import { setv } from '../classes';
import { isP } from '../promise';

/**
 * The reference `ref` for a parameter of type `vt` (of class `className`), read first when it is a
 * copy, or when the ordinary build passes its value (`checked`): that value must convert.
 */
export function argument(
	adapter: Adapter,
	ref: Ref,
	vt: number,
	className: string | undefined,
	checked: boolean,
): MaybePromise<Ref> {
	if (!checked && !(ref instanceof Cell)) return ref;
	const v = ref.get();
	if (vt === 9) return adapter.convertedRef(ref, vt, setv(v, className));
	const simple = v.vt === 9 ? resolveDefaultMaybe(v) : v;
	return isP(simple)
		? simple.then((x) => adapter.convertedRef(ref, vt, x))
		: adapter.convertedRef(ref, vt, simple);
}
