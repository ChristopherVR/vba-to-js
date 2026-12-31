// The members of a class with type parameters where its objects say what those are: `get` of
// `Box<Order>` gives an Order. VBA has one class for all of them, so what a member holds is still
// declared as a Variant.
import type * as B from '@babel/types';
import { classInfoOf, type ClassInfo, type MemberInfo, type TypeReader } from './class-info';
import { appliedNode, isPlain, isStructured } from './shapes';
import { heldArray, type VbaType } from './types';

/** The members of a generic class with these type arguments. */
export function appliedClass(
	cls: ClassInfo,
	args: readonly B.TSType[],
	types: TypeReader & { inVariant(t: VbaType): VbaType },
): ClassInfo {
	const members = new Map(cls.members);
	let { constructs } = cls;
	/** What the member holds, declared as it is. */
	const known = (declared: VbaType | null, given: VbaType | null): VbaType | null => {
		const own = declared && heldArray(declared);
		const t = given && heldArray(given);
		if (!own || !isStructured(t)) return declared;
		if (isPlain(own)) return types.inVariant(t);
		return own.name === t.name && !!own.list === !!t.list ? t : own;
	};
	const merge = (key: string, given: MemberInfo | undefined): void => {
		const own = members.get(key);
		if (!own || !given) return;
		const { takes } = given;
		members.set(key, { ...own, type: known(own.type, given.type), ...(takes && { takes }) });
	};
	for (const [key, all] of cls.said ?? [])
		for (const { names, node } of all) {
			const member = appliedNode(names, node, args);
			const type = node.type.startsWith('TS') ? 'TSInterfaceDeclaration' : 'ClassDeclaration';
			const one = classInfoOf(
				{ type, id: { type: 'Identifier', name: cls.name }, body: { body: [member] } } as never,
				types,
				true,
			);
			if (one.constructs) {
				({ constructs } = one);
				for (const [name, m] of one.members) merge(name, m);
			} else merge(key, one.members.values().next().value);
		}
	return { ...cls, members, ...(constructs && { constructs }) };
}
