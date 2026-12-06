// How generated code names a member called through an interface: `Interface.Member`. A plain name
// reaches only an object's own public members (late binding through `Object` never sees the
// private `Interface_Member` implementations, error 438 as in Office); a qualified name reaches
// the implementation of that interface, or the class's own member when the class is the interface.

const SEPARATOR = '.';

export const interfaceMember = (iface: string, member: string): string =>
	`${iface}${SEPARATOR}${member}`;

/** Splits a member name into its interface (or null) and member. VBA names never contain `.`. */
export function splitInterfaceMember(name: string): { iface: string | null; member: string } {
	const at = name.indexOf(SEPARATOR);
	return at < 0
		? { iface: null, member: name }
		: { iface: name.slice(0, at), member: name.slice(at + 1) };
}
