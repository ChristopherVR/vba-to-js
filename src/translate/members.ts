// How a procedure of the project is named and reached in TypeScript. A class's Sub, Function and
// parameterless Property become methods and `get`/`set` accessors; a Property with parameters, a
// Property of a standard module and a Property Set beside a Property Let become functions named
// `get_X`, `let_X` and `set_X`. A class implementing an interface names `IShape_Area` as `Area`.
import type { BoundModule, BoundProcedure, PropertyGroup } from 'vba-interpreter/semantic';

/** How one accessor of a group is written. */
export type AccessorForm =
	| { readonly style: 'method'; readonly name: string }
	| { readonly style: 'accessor'; readonly name: string };

/** The interface a member implements (`IShape_Area` of a class implementing IShape), if any. */
export function implementedBy(module: BoundModule, name: string): BoundModule | undefined {
	return module.implements.find((i) => name.toLowerCase().startsWith(`${i.name.toLowerCase()}_`));
}

/** The member name a procedure has in TypeScript (before accessor prefixes). */
export function memberName(proc: BoundProcedure, valueName: (n: string) => string): string {
	const iface = implementedBy(proc.module, proc.name);
	return valueName(iface ? proc.name.slice(iface.name.length + 1) : proc.name);
}

/** Whether a group's Property procedures are TypeScript accessors (`get X()`, `set X(v)`). */
export function usesAccessors(group: PropertyGroup): boolean {
	if (!group.module.perInstance || group.method) return false;
	const getOk = group.get === null || group.get.params.length === 0;
	const letOk = group.let === null || group.let.params.length === 1;
	const setOk = group.set === null || group.set.params.length === 1;
	return getOk && letOk && setOk;
}

/** How the accessor of a group for `access` is written. */
export function accessorForm(
	group: PropertyGroup,
	proc: BoundProcedure,
	valueName: (n: string) => string,
): AccessorForm {
	const name = memberName(proc, valueName);
	if (proc.kind === 'Sub' || proc.kind === 'Function') return { style: 'method', name };
	if (usesAccessors(group)) {
		// A Property Set beside a Property Let: the Let is the setter, the Set a method.
		if (proc.kind === 'PropertySet' && group.let) return { style: 'method', name: `set_${name}` };
		return { style: 'accessor', name };
	}
	const prefix = proc.kind === 'PropertyGet' ? 'get' : proc.kind === 'PropertyLet' ? 'let' : 'set';
	return { style: 'method', name: `${prefix}_${name}` };
}
