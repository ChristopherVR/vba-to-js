// Let assignment for generated code ([MS-VBAL] 5.4.3.8), on the runtime's shared rules
// (`vba-interpreter/runtime` let-member): a place not declared as an object stores an object's
// default member read once (a Variant) or its simple value (any other type), a place declared as
// an object assigns its object's default member with the right-hand side as it is, a compiled
// class's Property Let receives the right-hand side as it is, and a host's Let receives what a
// variable would store.
import {
	escape,
	hostLet,
	isCountingStore,
	letDefault,
	letValue,
	type LetPort,
	type MaybePromise,
	type Value,
} from 'vba-interpreter/runtime';
import { isLateTarget } from './adapt';

/**
 * Members as a Let reaches them: compiled class instances take the value as it is, host objects
 * what a variable would store; a host that does not count its references keeps what it is given,
 * so it is never terminated behind the host's back.
 */
export const letPort: LetPort<Value> = {
	let(o, name, args, value) {
		if (isLateTarget(o)) return o.let(name, args, value);
		return hostLet(o, name, args, value, isCountingStore(o) ? undefined : escape);
	},
	get: (o, name, args) => o.get(name, args),
};

/** What a Variant place stores (`$.lv`): an object's default member read once. */
export const lv = (v: Value): MaybePromise<Value> => letValue(v);

/** `x = value` where `x` is declared as an object (`$.ldef`): its object's default member. */
export const ldef = (target: Value, value: Value): MaybePromise<void> =>
	letDefault(target, value, letPort);

/** `F = value` for a function (`$.ldefR`): its result's default member; a result without one takes nothing. */
export const ldefR = (result: Value, value: Value): MaybePromise<void> =>
	result.vt === 9 ? letDefault(result, value, letPort) : undefined;
