// Arguments as a host object receives them: the values of the references a member call is given, once
// the objects of variables, elements and fields declared As New are made.
import {
	MISSING,
	type MaybePromise,
	type NamedArgs,
	type Ref,
	type Value,
} from 'vba-interpreter/runtime';
import { isRef, type LateArg, type LateNamed } from './late-arg';
import { isLazy, readRef } from './lazy';
import { isP } from './promise';

/** A host observes a named argument at evaluation time, even when a later argument writes
 * the variable. A project member instead receives its live reference. */
class NamedRef implements Ref {
	constructor(
		private readonly place: Ref,
		readonly snapshot: Value,
	) {}
	get(): Value {
		return this.place.get();
	}
	set(value: Value): void {
		this.place.set(value);
	}
}
export const namedRef = (place: Ref): MaybePromise<Ref> => {
	const v = readRef(place);
	return isP(v) ? v.then((x) => new NamedRef(place, x)) : new NamedRef(place, v);
};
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

/** Makes the objects of places declared As New, which a host is given; a Promise when one waits. */
export function objectsOf(args: readonly LateArg[]): Promise<void> | null {
	for (let i = 0; i < args.length; i++) {
		const a = args[i] as LateArg;
		if (!isRef(a) || !isLazy(a)) continue;
		const v = a.ensure();
		if (isP(v)) return v.then(() => objectsOf(args.slice(i + 1)) ?? undefined);
	}
	return null;
}

/** Calls `use` with the values of `args`, waiting for a Class_Initialize that has to run first. */
export function withValues<T>(
	args: readonly LateArg[],
	named: LateNamed | undefined,
	use: (values: readonly Value[], named: NamedArgs | undefined) => MaybePromise<T>,
): MaybePromise<T> {
	const go = () => use(args.map(hostValue), hostNamed(named));
	const waits = objectsOf(args);
	return waits ? waits.then(go) : go();
}
