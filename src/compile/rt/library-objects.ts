// Early-bound classes of the libraries a program may reference (`New Scripting.Dictionary`,
// `New RegExp`): a class the platform registered, else one the runtime has built in.
import {
	BUILTIN_OBJECTS,
	earlyBoundProgId,
	vObj,
	type Value,
	type VbaSession,
} from 'vba-interpreter/runtime';

/** A new object of the class `name` stands for, or null when no library here has it. */
export function newLibraryObject(session: VbaSession, name: string): Value | null {
	const early = earlyBoundProgId(name);
	const { objectFactories } = session;
	const make =
		objectFactories.get(name.toLowerCase()) ??
		(early ? (objectFactories.get(early) ?? BUILTIN_OBJECTS.get(early)) : undefined);
	return make ? vObj(make(session)) : null;
}
