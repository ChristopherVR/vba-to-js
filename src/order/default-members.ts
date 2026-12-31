// The default member (`VB_UserMemId = 0`) and the enumerator (`-4`) an object answers with. A class
// that marks none of its own answers as the interface it implements: with `Dim f As IFunc`, `f(2)`
// runs the `IFunc_Calc` of the class of the object.
import type { BoundModule, PropertyGroup } from 'vba-interpreter/semantic';

type Marked = 'defaultMember' | 'newEnum';

/** What answers for a class: its own member, or what it has for a member of `iface`. */
export interface MarkedMember {
	readonly group: PropertyGroup;
	readonly iface?: BoundModule;
}

export function markedMember(module: BoundModule, mark: Marked): MarkedMember | undefined {
	const own = module[mark];
	if (own) return { group: own };
	for (const iface of module.implements) {
		const member = iface[mark];
		const group = member && module.groups.get(`${iface.name}_${member.name}`.toLowerCase());
		if (group) return { group, iface };
	}
	return undefined;
}

/** The name the compiled class looks the member up by: `Calc`, or `IFunc.Calc` of an interface. */
export function markedName(module: BoundModule, mark: Marked): string | null {
	const found = markedMember(module, mark);
	if (!found) return null;
	return found.iface ? `${found.iface.name}.${found.iface[mark]!.name}` : found.group.name;
}

/** Whether an object of class `m` may be in a variable declared as `declared`. */
export const mayHold = (declared: BoundModule | null | undefined, m: BoundModule): boolean =>
	!!declared && (m === declared || m.implements.includes(declared));
