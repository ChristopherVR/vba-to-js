// Which object types check what is stored in them (error 13 for another class).
import { earlyBoundProgId } from 'vba-interpreter/runtime';
import type { StaticType } from 'vba-interpreter/semantic';

/**
 * The library classes whose variables take only their own objects: VBA's, the Scripting classes
 * without a ProgID by their qualified name, and those a ProgID makes.
 */
const CHECKED =
	/^((vba\.)?(collection|errobject)|scripting\.(drives?|files?|folders?|textstream))$/i;

/** The class an object stored in a place of type `to` has to be of, or null when any will do. */
export function checkedClass(to: StaticType): string | null {
	if (to.kind !== 'object' || to.className === null) return null;
	if (to.classModule !== null) return to.classModule;
	if (to.dataStruct) return null;
	const name = to.qualifiedName ?? to.className;
	return CHECKED.test(name) || earlyBoundProgId(name) !== undefined ? to.className : null;
}
