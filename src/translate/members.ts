// How a procedure of the project is named and reached in TypeScript. A class's Sub, Function and
// parameterless Property become methods and `get`/`set` accessors; a Property with parameters, a
// Property of a standard module and a Property Set beside a Property Let become functions named
// `get_X`, `let_X` and `set_X`. A class implementing an interface names `IShape_Area` as `Area`.
import type {
	BoundModule,
	BoundProcedure,
	BoundProgram,
	PropertyGroup,
	StaticType,
	VariableSymbol,
} from 'vba-interpreter/semantic';
import { isScriptingClass } from '../bridge/library-classes';
import { handedInterfaces } from '../order/handed-interfaces';
import type { GeneratedNames } from './generated';

/** How one accessor of a group is written. */
export type AccessorForm =
	| { readonly style: 'method'; readonly name: string }
	| { readonly style: 'accessor'; readonly name: string };

/** The Public variable of an interface that `name` implements: `IShape_Size` for `Public Size`. */
const fieldOf = (iface: BoundModule, name: string): string | undefined => {
	const key = name.slice(iface.name.length + 1).toLowerCase();
	return iface.variables.find((v) => v.isPublic && v.name.toLowerCase() === key)?.name;
};

/** The interface a member implements (`IShape_Area` of a class implementing IShape), if any. */
export function implementedBy(module: BoundModule, name: string): BoundModule | undefined {
	const key = name.toLowerCase();
	return module.implements.find(
		(i) =>
			key.startsWith(`${i.name.toLowerCase()}_`) &&
			(i.groups.has(key.slice(i.name.length + 1)) || fieldOf(i, name) !== undefined),
	);
}

/**
 * The name late-bound code reaches a procedure of a class by: its own when it is public, and
 * `Area` for `IShape_Area` when the program hands an IShape over as an Object. A member the class
 * itself has under that name goes first.
 */
export function lateName(bound: BoundProgram, proc: BoundProcedure): string | undefined {
	if (proc.isPublic) return proc.name;
	const { module } = proc;
	const iface = implementedBy(module, proc.name);
	if (!iface || !handedInterfaces(bound).has(iface)) return undefined;
	const name = proc.name.slice(iface.name.length + 1);
	const key = name.toLowerCase();
	const own =
		module.groups.has(key) ||
		module.variables.some((v) => v.isPublic && v.name.toLowerCase() === key);
	return own ? undefined : name;
}

/** The member name a procedure has in TypeScript (before accessor prefixes). */
function memberName(
	group: PropertyGroup,
	proc: BoundProcedure,
	valueName: (n: string) => string,
	generated: GeneratedNames,
): string {
	const iface = implementedBy(proc.module, proc.name);
	const declaration =
		iface?.groups.get(proc.name.slice(iface.name.length + 1).toLowerCase()) ?? group;
	const field = iface && declaration === group ? fieldOf(iface, proc.name) : undefined;
	const name = valueName(field ?? declaration.name);
	// A dollar inside an ordinary identifier cannot be confused with a VBA name.
	return generated.qualified.has(declaration) ? `${declaration.module.name}$${name}` : name;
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
	generated: GeneratedNames,
): AccessorForm {
	const name = memberName(group, proc, valueName, generated);
	if (proc.kind === 'Sub' || proc.kind === 'Function') return { style: 'method', name };
	if (usesAccessors(group) && !generated.waiting.has(group)) {
		// A Property Set beside a Property Let: the Let is the setter, the Set a method.
		if (proc.kind === 'PropertySet' && group.let)
			return { style: 'method', name: generated.accessor('set', name) };
		return { style: 'accessor', name };
	}
	const prefix = proc.kind === 'PropertyGet' ? 'get' : proc.kind === 'PropertyLet' ? 'let' : 'set';
	return { style: 'method', name: generated.accessor(prefix, name) };
}

/** The canonical spelling of an Err member. */
export function canonicalErr(name: string): string {
	const known = [
		'Number',
		'Description',
		'Source',
		'HelpFile',
		'HelpContext',
		'LastDllError',
		'Raise',
		'Clear',
	];
	return known.find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
}

/** A type naming a host class (`Dim r As Range`): its members are the host's. */
export const isHostType = (t: StaticType): boolean =>
	t.kind === 'object' &&
	t.classModule === null &&
	t.className !== null &&
	t.className.toLowerCase() !== 'collection' &&
	!isScriptingClass(t.className);

/**
 * Whether `watchEvents` connects a WithEvents variable, instead of each statement that sets it:
 * other modules can assign a Public one, and one that nothing sets is still declared so.
 */
export const isWatched = (v: VariableSymbol): boolean =>
	v.withEvents && (v.isPublic || !v.usage.setWritten);
