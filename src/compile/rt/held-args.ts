// `obj.Member(args)` where the member takes no arguments: they belong to what it holds.
import {
	escape,
	hostLet,
	isCountingStore,
	scalar,
	toLng,
	VbaRuntimeError,
	type MaybePromise,
	type Value,
} from 'vba-interpreter/runtime';
import { isLateTarget, type LateArg } from './adapt';
import { hostValue, indexed, objectOf, ownCall, setMember } from './objects';

/** `obj.Member(args)` where the member takes none: an element, or the default member, of its value. */
export function readWithArgs(held: Value, args: readonly LateArg[]): MaybePromise<Value> {
	const values = args.map(hostValue);
	if (held.vt === 8192) {
		const { v } = held;
		return indexed(
			values,
			(a) => toLng(scalar(a), v.env),
			(at) => v.get(at),
		);
	}
	if (held.vt !== 9) throw new VbaRuntimeError(450);
	const o = objectOf(held);
	return isLateTarget(o)
		? o.invoke('get', '', args)
		: ownCall(o, 'get', '', values, undefined, true);
}

/** `obj.Member(args) = value` where the member takes none: the default member of what it holds. */
export function storeWithArgs(
	held: Value,
	kind: 'let' | 'set',
	args: readonly LateArg[],
	value: Value,
): MaybePromise<void> {
	if (held.vt !== 9) throw new VbaRuntimeError(450);
	const o = objectOf(held);
	if (isLateTarget(o)) return o.storeMember(kind, '', args, value);
	const list = args.map(hostValue);
	if (kind === 'let') return hostLet(o, '', list, value, isCountingStore(o) ? undefined : escape);
	if (value.vt !== 9) throw new VbaRuntimeError(424);
	return setMember(o, '', list, value);
}
