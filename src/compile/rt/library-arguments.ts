// The runtime's library functions read an object argument's default member synchronously. A
// compiled class or an asynchronous host may answer with a Promise, so the runtime asks it first
// (`settleArguments`); this module says which objects those are.
import {
	settleArguments as settle,
	settleMember as settleOwn,
	type Awaits,
	type MaybePromise,
	type MemberArguments,
	type NamedArgs,
	type Value,
	type VbaObject,
	VbaRuntimeError,
} from 'vba-interpreter/runtime';
import { isLateTarget } from './adapt';
import { isP } from './promise';

export { ownObject } from 'vba-interpreter/runtime';

/** Whether an object's default member may answer later. */
const mayWait = (o: VbaObject): boolean => o.async === true || isLateTarget(o);

/** The arguments of library function `name` with the default members it will read answered. */
export const settleArguments = <A extends Value | undefined>(
	name: string,
	args: readonly A[],
	offset = 0,
	awaits?: Awaits,
): MaybePromise<readonly A[]> => settle(name, args, mayWait, offset, awaits);

/** `settleArguments` for a member call; any object but the runtime's own reads for itself. */
export const settleMember = (
	o: VbaObject,
	member: string,
	args: readonly Value[],
	named: NamedArgs | undefined,
	awaits?: Awaits,
): MaybePromise<MemberArguments> => settleOwn(o, member, { args, named }, mayWait, awaits);

/** What `LBound` or `UBound` is given. An object is no array, but its default member is read first. */
export function arrayArgument(v: Value, awaits: Awaits): MaybePromise<Value> {
	if (v.vt !== 9 || v.v === null) return v;
	const no = (): never => {
		throw new VbaRuntimeError(13);
	};
	const read = settleArguments('UBound', [v], 0, awaits);
	return isP(read) ? read.then(no) : no();
}
