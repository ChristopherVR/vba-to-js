// `obj.Prop(args) = v` on a host object. A read-only property (error 383) that returns an object
// takes the value through that object's default member, as VBA does for `Range("A1") = 5` or
// `ActiveCell = 5`: Excel's Range property has no Let, its result's Value is set.
import {
	VbaRuntimeError,
	type MaybePromise,
	type Value,
	type VbaObject,
} from 'vba-interpreter/runtime';
import { isP } from './promise';

export function letMember(
	o: VbaObject,
	name: string,
	args: readonly Value[],
	value: Value,
): MaybePromise<void> {
	const throughResult = (e: unknown): MaybePromise<void> => {
		if (!(e instanceof VbaRuntimeError) || e.number !== 383 || name === '') throw e;
		const viaResult = (target: Value): MaybePromise<void> => {
			if (target.vt !== 9 || target.v === null) throw e;
			return target.v.let('', [], value);
		};
		const got = o.get(name, args);
		return isP(got) ? got.then(viaResult) : viaResult(got);
	};
	let r: MaybePromise<void>;
	try {
		r = o.let(name, args, value);
	} catch (e) {
		return throughResult(e);
	}
	return isP(r) ? r.then(undefined, throughResult) : r;
}
