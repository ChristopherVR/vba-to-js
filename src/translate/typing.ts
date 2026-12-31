// The static type of an expression, as the translator uses it: the binder's type, refined where
// the binder says Variant but the translator knows better (a library function's result, a
// comparison of typed values, arithmetic on them, `Err.Number`). A refined type lets the
// operators use native JavaScript instead of the Variant helpers.
import { lengthArithmetic, sizeType } from '../order/declared-length';
import { wholeType } from '../order/whole-type';
import type { BinaryExpression, Expression } from 'vba-interpreter/lang';
import {
	VARIANT,
	scalarType,
	type BoundProgram,
	type ScalarType,
	type StaticType,
} from 'vba-interpreter/semantic';
import { readsValue } from '../order/paren';
import { libraryResultType } from './library-types';
import { FALSE_FOR_NULL, mayBeNull } from './nullable';

const RELATIONAL = new Set(['=', '<>', '<', '<=', '>', '>=', 'Like', 'Is']);
const LOGICAL = new Set(['And', 'Or', 'Xor', 'Eqv', 'Imp']);
const WHOLE = new Set(['\\', 'Mod']);
const INTEGERS = new Set(['Byte', 'Integer', 'Long', 'LongLong']);
const FLOATING = new Set(['+', '-', '*', '/']);
const HELD_BY_SINGLE = new Set(['Byte', 'Boolean', 'Integer', 'Single']);
const HELD_BY_DOUBLE = new Set(['Long', 'LongLong', 'LongPtr', 'Double']);
const ERR_TYPES: Readonly<Record<string, StaticType>> = {
	number: scalarType('Long'),
	description: scalarType('String'),
	source: scalarType('String'),
	helpfile: scalarType('String'),
	helpcontext: scalarType('Long'),
};

/** Arithmetic result order: the wider of two operand types (Boolean counts as Integer). */
const RANK = [
	'Boolean',
	'Byte',
	'Integer',
	'Long',
	'LongLong',
	'LongPtr',
	'Single',
	'Double',
	'Currency',
	'Decimal',
];

function wider(a: ScalarType, b: ScalarType): ReturnType<typeof scalarType> {
	const name = RANK.indexOf(a.name) >= RANK.indexOf(b.name) ? a.name : b.name;
	return scalarType(name === 'Boolean' ? 'Integer' : name);
}

/** A Variant array (`Array(...)`) or a String array (`Split`). */
const arrayOf = (element: StaticType): StaticType => ({
	kind: 'array',
	element,
	rank: null,
	fixed: false,
});

/**
 * `+`, `-`, `*` and `/` on a Single: a Single with the types it holds exactly, a Double with a Long
 * or a Double. The binder's own type is only approximate there. Undefined for anything else.
 */
function singleArithmetic(op: string, l: StaticType, r: StaticType): StaticType | undefined {
	if (!FLOATING.has(op) || l.kind !== 'scalar' || r.kind !== 'scalar') return;
	const other = l.name === 'Single' ? r : r.name === 'Single' ? l : undefined;
	if (!other) return;
	if (HELD_BY_SINGLE.has(other.name)) return scalarType('Single');
	return HELD_BY_DOUBLE.has(other.name) ? scalarType('Double') : undefined;
}

/** The type of a whole-number result whose operands are not all whole. */
function whole(bound: BoundProgram, e: BinaryExpression): ReturnType<typeof scalarType> {
	const wide = [e.left, e.right].some((part) => {
		const type = refinedType(bound, part);
		return type.kind === 'scalar' && type.name === 'LongLong';
	});
	return scalarType(wide ? 'LongLong' : 'Long');
}

/** Types by expression: a long sum asks for those of its parts again and again. */
const refined = new WeakMap<BoundProgram, WeakMap<Expression, StaticType>>();

export function refinedType(bound: BoundProgram, e: Expression): StaticType {
	let known = refined.get(bound);
	if (!known) refined.set(bound, (known = new WeakMap()));
	let type = known.get(e);
	if (!type) known.set(e, (type = refine(bound, e)));
	return type;
}

function refine(bound: BoundProgram, e: Expression): StaticType {
	const t = bound.typeOf(e);
	if (e.kind === 'Paren') return readsValue(bound, e) ? VARIANT : refinedType(bound, e.expression);
	const size =
		e.kind === 'Binary' || e.kind === 'Unary'
			? (lengthArithmetic(bound, e) ?? (t.kind === 'variant' ? wholeType(bound, e) : undefined))
			: sizeType(bound, e);
	if (size) return size;
	// Only a sum with a date, or what is left of one, is a Date again.
	const isDate = (type: StaticType) => type.kind === 'scalar' && type.name === 'Date';
	if (e.kind === 'Unary' && e.operator === 'Not' && t.kind === 'scalar') {
		const of = refinedType(bound, e.operand);
		if (of.kind === 'scalar' && of.name === 'LongLong') return of;
		if (t.name === 'Date' || t.name === 'String') return scalarType('Long');
	}
	if (e.kind === 'Binary' && isDate(t) && !FLOATING.has(e.operator)) return whole(bound, e);
	if (
		e.kind === 'Binary' &&
		LOGICAL.has(e.operator) &&
		t.kind === 'scalar' &&
		t.name !== 'LongLong'
	) {
		const result = whole(bound, e);
		if (result.name === 'LongLong') return result;
	}
	// `\` and `Mod` give a whole number, whatever they divide.
	if (e.kind === 'Binary' && WHOLE.has(e.operator) && t.kind === 'scalar' && !INTEGERS.has(t.name))
		return whole(bound, e);
	const nullable =
		e.kind === 'Unary' ||
		(e.kind === 'Binary' && e.operator !== '&' && !FALSE_FOR_NULL.has(e.operator));
	if (nullable && t.kind === 'variant' && mayBeNull(bound, e)) return VARIANT;
	if (e.kind === 'Binary' && FLOATING.has(e.operator)) {
		const l = refinedType(bound, e.left);
		const r = refinedType(bound, e.right);
		const single = singleArithmetic(e.operator, l, r);
		if (single) return single;
		const isText = (type: StaticType) => type.kind === 'scalar' && type.name === 'String';
		if (e.operator === '+' && isText(l) && isText(r)) return scalarType('String');
		if (isDate(t) && (e.operator === '*' || e.operator === '/')) return scalarType('Double');
		if (isDate(t) && !isDate(l) && !isDate(r))
			return l.kind === 'scalar' && r.kind === 'scalar' && !isText(l) && !isText(r)
				? wider(l, r)
				: VARIANT;
		if (isDate(t) && e.operator === '-') {
			if (!isDate(l)) return VARIANT;
			if (isDate(r)) return scalarType('Double');
		}
	}
	if (e.kind === 'Unary' && e.operator === '-' && t.kind === 'scalar') {
		if (t.name === 'Byte' || t.name === 'Boolean') return scalarType('Integer');
		if (t.name === 'String') return scalarType('Double');
	}
	if (e.kind === 'Name') {
		// The name of a form module is its default instance.
		const b = bound.binding(e);
		if (b?.kind === 'class' && b.module.kind === 'form')
			return { kind: 'object', className: b.module.name, classModule: b.module.name };
	}
	if (e.kind === 'AddressOf') return scalarType('LongPtr');
	if (t.kind !== 'variant') return t;
	const constant = wholeType(bound, e);
	if (constant) return constant;
	switch (e.kind) {
		case 'CallOrIndex': {
			const inv = bound.invocation(e);
			if (inv?.kind !== 'library') return t;
			const name = inv.entry.name.toLowerCase();
			if (name === 'array') return arrayOf(VARIANT);
			if (name === 'split') return arrayOf(scalarType('String'));
			const arg = inv.site.params[0]?.expression;
			return libraryResultType(inv.entry.name, arg ? refinedType(bound, arg) : undefined) ?? t;
		}
		case 'MemberAccess': {
			const b = bound.binding(e);
			return b?.kind === 'errMember' ? (ERR_TYPES[b.name.toLowerCase()] ?? t) : t;
		}
		case 'Unary': {
			const o = refinedType(bound, e.operand);
			if (e.operator === '-' && o.kind === 'scalar' && o.name === 'Byte')
				return scalarType('Integer');
			return o.kind === 'scalar' && o.name !== 'String' ? o : t;
		}
		case 'Binary': {
			const l = refinedType(bound, e.left);
			const r = refinedType(bound, e.right);
			if (l.kind !== 'scalar' || r.kind !== 'scalar') return t;
			if (RELATIONAL.has(e.operator)) return scalarType('Boolean');
			if (e.operator === '&') return scalarType('String');
			if (e.operator === '/' || e.operator === '^') return scalarType('Double');
			if (l.name === 'String' || r.name === 'String' || l.name === 'Date' || r.name === 'Date')
				return t;
			// And, Or, Xor, Eqv and Imp of two Booleans are Boolean; of numbers, bitwise.
			if (LOGICAL.has(e.operator) && l.name === 'Boolean' && r.name === 'Boolean')
				return scalarType('Boolean');
			const wide = wider(l, r);
			if (WHOLE.has(e.operator)) {
				// With a LongLong beside it, a Double or a Currency is read as one too.
				if (l.name === 'LongLong' || r.name === 'LongLong') return scalarType('LongLong');
				return INTEGERS.has(wide.name) ? wide : scalarType('Long');
			}
			return wide;
		}
		default:
			return t;
	}
}
