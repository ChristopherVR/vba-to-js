// The fields of a class, as JSON and console.log list them.
import type * as B from '@babel/types';
import { isGetter, type ClassOrigin } from '../desugar/class-origin';
import type { Unlisted } from '../desugar/private-names';

export interface Field {
	readonly name: string;
	readonly hidden: boolean;
	/** Whether only some objects get the field, which the others do not list. */
	readonly added?: boolean;
}

/** Whether a method or a field is one of the class's own, not of the class itself. */
export const own = (m: B.ClassBody['body'][number]): boolean => !(m as { static?: boolean }).static;

/** What JSON writes of an object of a class: its fields, and the getters of an object literal. */
export function valuesOf(d: B.ClassDeclaration): { name: string; hidden: boolean }[] {
	const { ofLiteral }: ClassOrigin = d.body;
	if (!ofLiteral) return fieldsOf(d);
	return ofLiteral
		.filter((p) => p.says === null || isGetter(p))
		.map(({ name }) => ({ name, hidden: false }));
}

/** The fields of an object of a class in TypeScript's order: parameter properties, then the declared. */
export function fieldsOf(d: B.ClassDeclaration): Field[] {
	const out: Field[] = [];
	const isHidden = (a: string | null | undefined): boolean => a === 'private' || a === 'protected';
	for (const m of d.body.body) {
		if (m.type !== 'ClassMethod' || m.kind !== 'constructor') continue;
		for (const p of m.params) {
			if (p.type !== 'TSParameterProperty') continue;
			const id = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
			if (id.type === 'Identifier')
				out.push({
					name: id.name,
					hidden: p.accessibility !== 'public' && p.accessibility != null,
				});
		}
	}
	for (const m of d.body.body)
		if (
			m.type === 'ClassProperty' &&
			own(m) &&
			m.key.type === 'Identifier' &&
			!(m as Unlisted).unlisted
		)
			out.push({
				name: m.key.name,
				hidden: isHidden(m.accessibility),
				added: !!(m as Unlisted).added,
			});
	return out;
}
