// Numbers that a variable of an Enum type holds without being one of its members. VBA stores any
// Long there; TypeScript takes a literal only from the enum, so another one is written `5 as Color`.
import type { Expression } from 'vba-interpreter/lang';
import {
	libraryEnum,
	type BoundProgram,
	type EnumMemberSymbol,
	type StaticType,
} from 'vba-interpreter/semantic';
import { castTo, type Expr } from '../ts/ast';
import type { TypeMapper } from './types';

const number = (e: Expression | null): number | undefined => {
	if (e?.kind === 'NumberLiteral') return e.value;
	if (e?.kind !== 'Unary' || e.operator !== '-') return undefined;
	const value = number(e.operand);
	return value === undefined ? undefined : -value;
};

/** The members of an Enum by name, each with its value where that is known from the source. */
function valuesOf(bound: BoundProgram, name: string): readonly [string, number | undefined][] {
	for (const m of bound.modules) {
		const found = m.enums.find((e) => e.name.toLowerCase() === name.toLowerCase());
		if (!found) continue;
		let at: number | undefined = -1;
		return found.members.map((member) => {
			at = member.value ? number(member.value) : at === undefined ? undefined : at + 1;
			return [member.name, at];
		});
	}
	return [];
}

/** Whether the Enum has a member known to have the value. */
const has = (bound: BoundProgram, name: string, value: number): boolean =>
	valuesOf(bound, name).some(([, v]) => v === value);

/**
 * The member (`#name`) that each member and each number of an Enum of the project stands for. A
 * member whose value is not known stands for itself.
 */
export function enumMembers(
	bound: BoundProgram,
	t: StaticType,
): ReadonlyMap<string, string> | undefined {
	if (t.kind !== 'scalar' || t.enumName === null) return undefined;
	const out = new Map<string, string>();
	for (const [name, value] of valuesOf(bound, t.enumName)) {
		const first = (value !== undefined && out.get(String(value))) || `#${name}`;
		if (value !== undefined) out.set(String(value), first);
		out.set(`#${name}`, first);
	}
	return out;
}

/** `expr`, stored into a place of type `t`, as TypeScript accepts it. */
export function enumLiteral(
	bound: BoundProgram,
	types: TypeMapper,
	expr: Expr,
	t: StaticType,
): Expr {
	if (t.kind !== 'scalar' || t.enumName === null || libraryEnum(t.enumName)) return expr;
	const literal = expr.kind === 'unary' && expr.op === '-' ? expr.operand : expr;
	if (literal.kind !== 'lit') return expr;
	const value = Number(literal.text) * (literal === expr ? 1 : -1);
	return Number.isNaN(value) || has(bound, t.enumName, value) ? expr : castTo(expr, types.ts(t));
}

const LAST = 2_147_483_647;

/**
 * Members without a value count on from the one before ([MS-VBAL] 5.2.3.4). The member counts past the largest Long, from a number written before it: using it raises 6.
 */
export function overflows(member: EnumMemberSymbol): boolean {
	let steps = 0;
	let m = member;
	for (; !m.value && m.previous; m = m.previous) steps++;
	return steps > 0 && m.value?.kind === 'NumberLiteral' && Number(m.value.value) + steps > LAST;
}
