// `CallByName` on an object of the program: a late-bound call, so variables among its arguments go
// by reference. Its call type asks for one kind of member only: `VbMethod` finds no property and
// `VbGet` no Function; both together find either.
import {
	VB_GET,
	VB_LET,
	VB_METHOD,
	VB_SET,
	callByName as callHost,
	toLng,
	toStr,
	VbaRuntimeError,
	withErrorsByName,
	type Awaits,
	type MaybePromise,
	type Value,
	type VbaSession,
} from 'vba-interpreter/runtime';
import { ClassInstance } from './classes';
import { whileAllHeld } from './holding';
import { withValues } from './host-arguments';
import { isRef, type LateArg } from './late-arg';
import { readRef } from './lazy';
import { settleArguments } from './library-arguments';
import { heldBy } from './pins';
import { isP } from './promise';

const nothing = (r: MaybePromise<void>): MaybePromise<Value> =>
	isP(r) ? r.then(() => ({ vt: 0 }) as Value) : { vt: 0 };

export function callByName(
	target: ClassInstance,
	name: string,
	type: number,
	args: readonly LateArg[],
): MaybePromise<Value> {
	const store = (kind: 'let' | 'set'): MaybePromise<Value> => {
		const last = args.at(-1);
		if (!last) throw new VbaRuntimeError(kind === 'let' ? 450 : 424);
		const put = (v: Value): MaybePromise<Value> => {
			if (kind === 'set' && v.vt !== 9) throw new VbaRuntimeError(424);
			return nothing(target.storeMember(kind, name, args.slice(0, -1), v));
		};
		const v = isRef(last) ? readRef(last) : last;
		return isP(v) ? v.then(put) : put(v);
	};
	switch (type) {
		case VB_METHOD:
			return target.invoke('call', name, args);
		case VB_GET:
			if (target.cls.lookup(name)?.call) throw new VbaRuntimeError(450);
			return target.invoke('get', name, args);
		case VB_METHOD | VB_GET:
			return target.invoke('get', name, args);
		case VB_LET:
			return store('let');
		case VB_SET:
			return store('set');
		default:
			throw new VbaRuntimeError(5);
	}
}

/** `CallByName(object, name, type, args)` on any object: a host's takes values. */
export const byName =
	(session: VbaSession, awaits: Awaits) =>
	(object: Value, name: Value, type: Value, args: readonly LateArg[]): MaybePromise<Value> => {
		const target = object.vt === 9 ? object.v : null;
		if (target instanceof ClassInstance)
			return whileAllHeld(args.map(heldBy), () =>
				withErrorsByName(() =>
					callByName(target, toStr(name, session), toLng(type, session), args),
				),
			);
		return withValues(args, undefined, (values) => {
			const given = settleArguments('CallByName', [object, name, type, ...values], 0, awaits);
			const call = (all: readonly Value[]) =>
				callHost(all[0] as Value, name, type, all.slice(3), session);
			return isP(given) ? given.then(call) : call(given);
		});
	};
