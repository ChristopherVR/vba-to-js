// `repo.byId(id)` through an interface whose method gives `User | undefined`: a class whose own
// method says no type gives a Variant, Empty for undefined, which VBA cannot Set.
import type * as B from '@babel/types';
import type { ClassInfo, MemberInfo } from './class-info';
import type { ProgramInfo } from './program-info';
import type { VbaType } from './types';

/** Whether a member of a class always gives an object, or Nothing. */
export function givesObject(member: MemberInfo | undefined): boolean {
	const t = member?.type;
	// (`left?: Node` is a field As Node, Nothing for undefined.)
	const isLess = member?.kind === 'method' && !!t?.undef;
	return !!t?.object && !t.array && !t.list && !isLess && !t.missing;
}

/** Whether what runs for a member of an interface or a base class may give Empty for an object. */
export function mayGiveEmpty(
	program: ProgramInfo,
	classOf: (e: B.Node) => ClassInfo | null,
	e: B.Node,
): boolean {
	const at = e.type === 'CallExpression' || e.type === 'OptionalCallExpression' ? e.callee : e;
	if (at.type !== 'MemberExpression' && at.type !== 'OptionalMemberExpression') return false;
	if (at.computed || at.property.type !== 'Identifier') return false;
	const said = classOf(at.object);
	const key = at.property.name.toLowerCase();
	const own = said?.members.get(key);
	if (!said || !isMaybe(own?.type)) return false;
	return behind(program, said.name).some((c) => {
		const member = c.members.get(key);
		return !!member && member !== own && !givesObject(member);
	});
}

const isMaybe = (t: VbaType | null | undefined): boolean => !!t && (!!t.object || !!t.base);

/** The classes that extend a class or implement an interface. */
function behind(program: ProgramInfo, name: string): readonly ClassInfo[] {
	const lower = (s: string): string => s.toLowerCase();
	const below = new Set(program.classesOf(name).map(lower));
	return [...program.classes.values()].filter(
		(c) => below.has(lower(c.name)) || c.implements.some((i) => lower(i) === lower(name)),
	);
}
