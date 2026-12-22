// What loops and computed jumps ask of a value: `For Each` over anything enumerable, the bounds and
// counter of a `For`, the selector of `On n GoTo` and the place a `Return` goes back to.
import {
	add,
	letAs,
	noMember,
	scalar,
	toDbl,
	toInt,
	vInt,
	VbaRuntimeError,
	VT,
	type VbaArray,
} from 'vba-interpreter/runtime';
import { NEW_ENUM } from '../bridge/names';
import { arrayStore } from './array-store';
import { dropLoop } from './lifetime';
import { dispatchName } from './lookup';
import { runtimeObject } from './runtime-object';
import { session } from './session';
import { isScalar, needsObject, vbMember } from './statements';
import { fromStored, fromVariant, toValue, type Variant } from './values';

/**
 * `For Each x In obj`: arrays and iterables as they are. An unallocated array raises 92, Nothing 91
 * and a value without elements 13, 424 or 438. With inline Resume Next, a simple control variable
 * retains its value and the body runs once on the broken loop.
 */
export function each(target: Variant, resumeItem?: readonly [Variant]): Iterable<Variant> {
	try {
		return elementsOf(target);
	} catch (error) {
		dropLoop(target);
		if (!resumeItem || !(error instanceof VbaRuntimeError)) throw error;
		session().err.capture(error);
		return resumeItem;
	}
}

function elementsOf(target: Variant): Iterable<Variant> {
	const bridge = runtimeObject(target);
	if (bridge) return bridge.each();
	const store = arrayStore(target);
	if (store?.rank === 0) throw new VbaRuntimeError(92);
	if (store) return locking(store, target as Iterable<Variant>);
	if (Array.isArray(target)) return target;
	if (target === undefined || toValue(target).vt === VT.Null) throw new VbaRuntimeError(424);
	if (target !== null && isScalar(target)) throw new VbaRuntimeError(13);
	needsObject(target, '_NewEnum');
	const name = dispatchName(target, NEW_ENUM);
	const values = name ? vbMember(target, name) : target;
	if (values !== null && typeof values === 'object' && Symbol.iterator in values)
		return values as Iterable<Variant>;
	return noMember('_NewEnum');
}

/** Walks an array, which cannot be resized meanwhile (error 10). */
function* locking(store: VbaArray, items: Iterable<Variant>): Generator<Variant> {
	store.locked++;
	try {
		yield* items;
	} finally {
		store.locked--;
	}
}

/** Round the selector once, then validate the range for computed jumps. */
export function onBranch(value: Variant): number {
	const index = toInt(scalar(toValue(value)), session());
	if (index < 0 || index > 255) throw new VbaRuntimeError(5);
	return index;
}

/** `Return` after `GoSub`: the place to continue at; error 3 when no GoSub is pending. */
export function popReturn(stack: Pick<string[], 'pop'>): string {
	const to = stack.pop();
	if (to === undefined) throw new VbaRuntimeError(3);
	return to;
}

/**
 * A bound of a For loop from a Variant, for JavaScript to compare: Empty is 0, a String its number
 * (`start` keeps it, as the counter does), and Null raises 94.
 */
export function loopBound(value: Variant, start?: 'start'): Variant {
	const v = scalar(toValue(value));
	if (v.vt === VT.Null) throw new VbaRuntimeError(94);
	if (v.vt === VT.Empty) return 0;
	if (v.vt !== VT.String) return value;
	const number = toDbl(v, session());
	return start ? value : number;
}

/** Next adds the frozen Step to the value currently in the loop variable. */
export function nextCounter(
	counter: Variant,
	type:
		| 'Byte'
		| 'Integer'
		| 'Long'
		| 'Single'
		| 'Date'
		| 'Variant'
		| 'Currency'
		| 'LongLong'
		| 'LongPtr'
		| 'Decimal',
	step?: Variant,
): Variant {
	const s = session();
	const delta = arguments.length === 2 ? vInt(1) : toValue(step);
	const value = toValue(counter);
	if (type === 'Variant') return fromVariant(add(value, delta, false, s));
	const vt = type === 'LongPtr' ? VT.LongLong : VT[type];
	const exact =
		type === 'Currency' || type === 'LongLong' || type === 'LongPtr' || type === 'Decimal';
	const next = add(exact ? letAs(vt, value, s) : value, delta, true, s);
	return fromStored(letAs(vt, next, s));
}
