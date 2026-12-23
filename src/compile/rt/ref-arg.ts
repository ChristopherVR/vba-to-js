// ByRef arguments whose static type does not say that they hold what the parameter takes: an element
// read from a Variant, an object given for a class. A debug build checks more of them, as it passes
// by reference what an ordinary one passes by value.
import {
	Cell,
	resolveDefaultMaybe,
	type MaybePromise,
	type Ref,
	type Value,
} from 'vba-interpreter/runtime';
import { fits, type Adapter } from './adapt';
import { putObject } from './class-values';
import { isLazy } from './lazy';
import { isP } from './promise';

/**
 * The reference `ref` for a parameter of type `vt` (of class `className`: its object must be of
 * that class, error 13). A copy is converted, and so is a value the ordinary build passes
 * (`checked`). A variable of another type gets a parameter of its own, which the call writes back.
 */
export function refArgument(
	adapter: Adapter,
	ref: Ref,
	vt: number,
	className: string | undefined,
	checked: boolean,
): MaybePromise<Ref> {
	const converts = !fits(ref, vt);
	if (vt === 9) {
		// Declared As New: it holds no other class, and its object is made when it is first read.
		if (isLazy(ref) && !converts) return ref;
		if (!converts && className === undefined && !checked && !(ref instanceof Cell)) return ref;
		const v = putObject(ref.get(), className);
		return converts ? adapter.converted(ref, vt, v) : ref;
	}
	if (!converts && !checked && !(ref instanceof Cell)) return ref;
	const v = ref.get();
	const use = (x: Value): Ref =>
		converts ? adapter.converted(ref, vt, x) : adapter.convertedRef(ref, vt, x);
	const simple = v.vt === 9 ? resolveDefaultMaybe(v, 0, adapter.awaits) : v;
	return isP(simple) ? simple.then(use) : use(simple);
}
