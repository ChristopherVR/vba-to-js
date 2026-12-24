// `obj.Member(args)` where the member takes no arguments: they belong to what it holds.
import {
	scalar,
	toLng,
	VbaRuntimeError,
	type MaybePromise,
	type Value,
} from 'vba-interpreter/runtime';
import type { LateArg } from './late-arg';
import { isLateTarget } from './late-target';
import { isCollection, letItem } from './let';
import { withValues } from './host-arguments';
import { indexed, objectOf, ownCall, setMember, type HostFacts } from './objects';

/** `obj.Member(args)` where the member takes none: an element, or the default member, of its value. */
export function readWithArgs(
	held: Value,
	args: readonly LateArg[],
	facts: HostFacts,
): MaybePromise<Value> {
	if (held.vt === 8192) {
		const { v } = held;
		const index = (a: Value) => toLng(scalar(a), v.env);
		return withValues(args, undefined, (values) =>
			indexed(values, index, (at) => v.get(at), facts.awaits, held),
		);
	}
	// The arguments are read before the call fails, which makes the object of one declared As New.
	if (held.vt !== 9)
		return withValues(args, undefined, () => {
			throw new VbaRuntimeError(450);
		});
	const o = objectOf(held);
	if (isLateTarget(o)) return o.invoke('get', '', args);
	return withValues(args, undefined, (values) => ownCall(o, 'get', '', values, undefined, facts));
}

/** `obj.Member(args) = value` where the member takes none: the default member of what it holds. */
export function storeWithArgs(
	held: Value,
	kind: 'let' | 'set',
	args: readonly LateArg[],
	value: Value,
	facts: HostFacts,
): MaybePromise<void> {
	if (held.vt !== 9)
		return withValues(args, undefined, () => {
			throw new VbaRuntimeError(451);
		});
	const o = objectOf(held);
	if (isLateTarget(o)) return o.storeMember(kind, '', args, value);
	return withValues(args, undefined, (list) => {
		// Found late, an item that is no object is read-only (451).
		if (kind === 'let' && isCollection(o)) return letItem(o, '', list, value, facts.lets, 451);
		if (kind === 'let') return facts.lets.host(o, '', list, value);
		if (value.vt !== 9) throw new VbaRuntimeError(424);
		return setMember(o, '', list, value);
	});
}
