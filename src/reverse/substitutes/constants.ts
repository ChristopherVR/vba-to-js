// Members that are constants of a module: a property of a `const` object written as one constant
// per property (`Limits.max` is `Limits_max`, see module-init.ts), and a member of an enum of
// constants (`Color.Red` is `Color_Red`). A constant of another module is qualified with its module.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, type Out } from '../syntax';
import type { VbaType } from '../types';

export class ModuleConstants {
	constructor(private readonly x: ExpressionWriter) {}

	/** The constant a member names, if it is one. */
	private constant(
		e: B.MemberExpression | B.OptionalMemberExpression,
	): { name: string; type: VbaType | null } | null {
		const o = e.object;
		if (o.type !== 'Identifier') return null;
		const { proc } = this.x;
		// (`mode` hides no enum `Mode`.)
		if (proc.locals.has(o.name.toLowerCase()) && proc.lookup(o.name)) return null;
		const key =
			!e.computed && e.property.type === 'Identifier'
				? e.property.name
				: e.property.type === 'StringLiteral'
					? e.property.value
					: null;
		if (key === null) return null;
		const own = this.x.ctx.constObjects.get(o.name.toLowerCase())?.get(key);
		if (own) return { name: own, type: null };
		const imported = this.x.ctx.imported.get(o.name);
		const enumName = imported?.name ?? o.name;
		const found = this.x.ctx.program.constantEnums.get(enumName.toLowerCase());
		const member = found?.names.get(key);
		if (!found || !member) return null;
		return { name: imported ? `${imported.module}.${member}` : member, type: found.type };
	}

	member(e: B.MemberExpression | B.OptionalMemberExpression): Out | null {
		const c = this.constant(e);
		return c ? atom(c.name) : null;
	}

	constantType(e: B.MemberExpression | B.OptionalMemberExpression): VbaType | null {
		return this.constant(e)?.type ?? null;
	}
}
