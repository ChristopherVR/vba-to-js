// ByRef arguments whose static type does not say that they hold what the parameter takes: an element
// read from a Variant, an object given for a class. A debug build checks more of them, as it passes
// by reference what an ordinary one passes by value.
import { Cell, resolveDefaultMaybe, type MaybePromise, type Ref } from 'vba-interpreter/runtime';
import type { Adapter } from './adapt';
import { putObject } from './class-values';
import { isP } from './promise';

/**
 * The reference `ref` for a parameter of type `vt` (of class `className`: its object must be of
 * that class, error 13). A copy is converted, and so is a value the ordinary build passes
 * (`checked`).
 */
export function refArgument(
	adapter: Adapter,
	ref: Ref,
	vt: number,
	className: string | undefined,
	checked: boolean,
): MaybePromise<Ref> {
	if (vt === 9) {
		if (className !== undefined || checked || ref instanceof Cell) putObject(ref.get(), className);
		return ref;
	}
	if (!checked && !(ref instanceof Cell)) return ref;
	const v = ref.get();
	const simple = v.vt === 9 ? resolveDefaultMaybe(v) : v;
	return isP(simple)
		? simple.then((x) => adapter.convertedRef(ref, vt, x))
		: adapter.convertedRef(ref, vt, simple);
}
