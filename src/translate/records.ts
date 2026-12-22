// `LSet a = b` between records: which records have an image that can be copied, and the arguments
// of the helper that copies it.
import type { Expression } from 'vba-interpreter/lang';
import type { BoundProgram, StaticType } from 'vba-interpreter/semantic';
import type { Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { recordLayout } from './files';
import { fixedWidth } from './types';

/** A record without references (variable strings, Variants, objects, dynamic arrays): its memory is
 * its value, which LSet can copy between any two such records. */
function plainRecord(type: StaticType, depth = 0): boolean {
	if (type.kind !== 'udt' || depth > 64) return false;
	const plain = (t: StaticType): boolean =>
		t.kind === 'scalar' ? t.name !== 'String' || !!t.fixedLength : plainRecord(t, depth + 1);
	return type.udt.fields.every((f) =>
		f.type.kind === 'array' ? !!f.bounds?.length && plain(f.type.element) : plain(f.type),
	);
}

/** Only fixed strings and other such records have a portable LSet image. */
function fixedRecord(bound: BoundProgram, type: StaticType, seen = new Set<object>()): boolean {
	if (type.kind !== 'udt' || seen.has(type.udt)) return false;
	seen.add(type.udt);
	const ok = type.udt.fields.every(
		({ type: field }) => fixedWidth(bound, field) !== undefined || fixedRecord(bound, field, seen),
	);
	seen.delete(type.udt);
	return ok;
}

/** The arguments of `LSetRecord`; null when a record holds references. */
export function recordArguments(
	x: ExpressionTranslator,
	target: Expression,
	value: Expression,
): Expr[] | null {
	const type = x.typeOf(target);
	const source = x.typeOf(value);
	const places = (): Expr[] => [x.expr(target), x.expr(value)];
	if (fixedRecord(x.ctx.bound, type) && fixedRecord(x.ctx.bound, source)) return places();
	if (!plainRecord(type) || !plainRecord(source)) return null;
	const to = recordLayout(x, type);
	const from = recordLayout(x, source);
	return to && from ? [...places(), to, from] : null;
}
