// `Len(place)` and `LenB(place)`: Excel answers the size of the declared type for a variable,
// element or field of a scalar type other than String and of a user-defined type, in parentheses
// or not. It reads nothing: an index is not evaluated. The size is an Integer when it fits in one.
import type { Expression } from 'vba-interpreter/lang';
import {
	scalarType,
	type BoundProgram,
	type ScalarType,
	type StaticType,
} from 'vba-interpreter/semantic';
import { constantOf, recordSize } from './record-size';

const PLACES: ReadonlySet<string> = new Set(['variable', 'param', 'udtField', 'result']);
const SIZES: Readonly<Record<number, number>> = {
	...{ 2: 2, 3: 4, 4: 4, 5: 8, 6: 8, 7: 8, 11: 2, 17: 1, 20: 8 },
};
const INTEGER = scalarType('Integer');

export interface DeclaredLength {
	readonly bytes: number;
	/** The VT of a scalar; 36 for a record and 8 for the `LenB` of a fixed-length String. */
	readonly vt: number;
}

/** The size `name(argument)` gives, if it depends on nothing but the declaration. */
export function declaredLength(
	bound: BoundProgram,
	name: string,
	argument: Expression | null | undefined,
): DeclaredLength | undefined {
	if (name !== 'Len' && name !== 'LenB') return undefined;
	let e = argument;
	while (e?.kind === 'Paren') e = e.expression;
	if (!e || !isPlace(bound, e)) return undefined;
	const type = bound.typeOf(e);
	if (type.kind === 'udt') {
		const bytes = recordSize(bound, type.udt, name === 'LenB');
		return bytes === undefined ? undefined : { bytes, vt: 36 };
	}
	if (type.kind !== 'scalar') return undefined;
	if (type.vt !== 8) return { bytes: SIZES[type.vt] as number, vt: type.vt };
	const width = name === 'LenB' && type.fixedLength ? constantOf(bound, type.fixedLength) : null;
	return width ? { bytes: width * 2, vt: 8 } : undefined;
}

export function isPlace(bound: BoundProgram, e: Expression): boolean {
	if (e.kind === 'CallOrIndex') return bound.invocation(e)?.kind === 'index';
	if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return false;
	return PLACES.has(bound.binding(e)?.kind ?? '');
}

/** The type of a length: an Integer when it fits in one. */
export const lengthTypeOf = ({ bytes }: DeclaredLength): ScalarType =>
	bytes <= 32_767 ? INTEGER : scalarType('Long');

/** The type of `Len(place)`, when it is such a size. */
export function sizeType(bound: BoundProgram, e: Expression): ScalarType | undefined {
	const inv = e.kind === 'CallOrIndex' ? bound.invocation(e) : undefined;
	if (inv?.kind !== 'library') return undefined;
	const size = declaredLength(bound, inv.entry.name, inv.site.params[0]?.expression);
	return size && lengthTypeOf(size);
}

const RANK = ['Boolean', 'Byte', 'Integer', 'Long', 'Single', 'Double'];
const SAME = new Set(['+', '-', '*', '\\', 'Mod', 'And', 'Or', 'Xor', 'Eqv', 'Imp']);

/** The type of arithmetic on such a size, which the binder knows only as a number. */
export function lengthArithmetic(bound: BoundProgram, e: Expression): StaticType | undefined {
	if (e.kind === 'Paren') return lengthArithmetic(bound, e.expression);
	if (e.kind === 'CallOrIndex') return sizeType(bound, e);
	if (e.kind === 'Unary') return lengthArithmetic(bound, e.operand);
	if (e.kind !== 'Binary' || !SAME.has(e.operator)) return undefined;
	const left = lengthArithmetic(bound, e.left);
	const right = lengthArithmetic(bound, e.right);
	if (!left && !right) return undefined;
	const names = [left ?? bound.typeOf(e.left), right ?? bound.typeOf(e.right)].map((t) =>
		t.kind === 'scalar' && t.enumName === null ? RANK.indexOf(t.name) : -1,
	);
	const wide = Math.max(...names, 2);
	return names.includes(-1) || wide > 3 ? undefined : scalarType(wide === 2 ? 'Integer' : 'Long');
}
