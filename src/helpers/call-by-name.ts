// `CallByName(object, "Name", type, ...args)`: a member reached by its name. The runtime's own
// function calls methods and reads properties; a store into an object of the program goes where a
// late-bound one does (`stores.ts`), which knows what a Property Let receives.
import { toLng, toStr, VbaRuntimeError, VT, withErrorsByName } from 'vba-interpreter/runtime';
import { hostArgument } from './late-args';
import { lib } from './library-adapter';
import { runtimeObject } from './runtime-object';
import { session } from './session';
import { vbCallAs } from './statements';
import { vbSetMember, vbStoreIndex } from './stores';
import { toValue, type Variant } from './values';

/** `VbCallType`. */
export const CALL_TYPES = { VB_METHOD: 1, VB_GET: 2, VB_LET: 4, VB_SET: 8 } as const;

/** The member's own value: a number keeps its type, as in a late-bound call. */
const library = lib<(...args: Variant[]) => Variant>('CallByName', 0, false, true);

export function CallByName(
	object: Variant,
	name: Variant,
	type: Variant,
	...args: Variant[]
): Variant {
	const own = typeof object === 'object' && object !== null && !runtimeObject(object);
	if (!own || toValue(object).vt !== VT.Object)
		return library(object, name, type, ...args.map(hostArgument));
	const key = toStr(toValue(name), session());
	const access = toLng(toValue(type), session());
	return withErrorsByName(() => onOwn(object, key, access, args)) as Variant;
}

/** On an object of the program. */
function onOwn(object: object, key: string, access: number, args: Variant[]): Variant {
	if (access !== CALL_TYPES.VB_LET && access !== CALL_TYPES.VB_SET)
		return access === CALL_TYPES.VB_METHOD || access === CALL_TYPES.VB_GET
			? vbCallAs(object, key, access === CALL_TYPES.VB_METHOD, args)
			: library(object, key, access, ...args.map(hostArgument));
	if (args.length === 0) return library(object, key, access);
	const values = args.map(hostArgument);
	const how = access === CALL_TYPES.VB_SET ? 'set' : 'let';
	if (how === 'set' && toValue(values.at(-1)).vt !== VT.Object) throw new VbaRuntimeError(424);
	if (values.length > 1) vbStoreIndex(object, key, how, ...values);
	else vbSetMember(object, key, values[0], how);
	return undefined;
}
