// Let coercion: what VBA does to a value stored into a variable (or passed to a parameter) of a
// declared type. The translator writes the implicit conversion (`asLong`, `asString`, ...) only where
// it can change the value: a Double stored into a Long rounds half to even, a number stored into
// a String formats, a Variant converts. Same-type stores stay plain. A Let of an object reads its
// default member first (`asVariant`), which passing an object to a parameter does not.
import type { AssignmentStatement, Expression } from 'vba-interpreter/lang';
import {
	basicAssignment,
	VARIANT,
	type ObjectType,
	type StaticType,
} from 'vba-interpreter/semantic';
import { CONVERSION_OF_TYPE, implicitConversion, LET_VARIANT } from '../bridge/names';
import { call, id, lit, present, str, type Expr } from '../ts/ast';
import { enumLiteral } from './enums';
import type { ExpressionTranslator, TExpr } from './expressions';
import { accessorForm } from './members';
import { mayBeNull } from './nullable';
import { textOperand, variantExpr } from './numeric-variant';
import { wideNumber } from './wide';
import { currencyValue } from './precision';
import { categoryOf, isByteArray, isNumber, widthExpression } from './types';

/** Width order of the whole-number types: storing into a narrower one may overflow. */
const WIDTH: Readonly<Record<string, number>> = {
	Byte: 1,
	Integer: 2,
	Long: 3,
	LongLong: 4,
	LongPtr: 4,
};

const RANGE: Readonly<Record<string, readonly [number, number]>> = {
	Byte: [0, 255],
	Integer: [-32768, 32767],
	Long: [-2147483648, 2147483647],
};

/** A literal number that needs no whole-number rounding or narrowing. */
function fitsLiteral(source: Expression | undefined, target: string): boolean {
	let e = source;
	let sign = 1;
	if (e?.kind === 'Unary' && e.operator === '-') {
		sign = -1;
		e = e.operand;
	}
	if (e?.kind !== 'NumberLiteral') return false;
	const v = sign * e.value;
	const range = RANGE[target];
	if (range) return Number.isInteger(v) && v >= range[0] && v <= range[1];
	return Number.isInteger(v) && v >= -(2 ** 63) && v < 2 ** 63;
}

const isSingle = (type: StaticType): boolean => type.kind === 'scalar' && type.name === 'Single';

export function coerce(
	x: ExpressionTranslator,
	v: TExpr,
	target: StaticType,
	source?: Expression,
): Expr {
	if (target.kind !== 'scalar') return v.expr;
	const width = widthExpression(x, target);
	if (width !== undefined) {
		const value = source && isSingle(v.type) ? textOperand(x, source) : v.expr;
		return call(x.helper('asFixedString'), [value, width]);
	}
	const name = target.enumName !== null ? 'Long' : target.name;
	// A Single, or a product that may be one, is text by its own digits.
	const computed = v.type.kind === 'variant';
	const text = name === 'String' && source && (isSingle(v.type) || computed);
	const convert = (): Expr =>
		call(x.helper(name in CONVERSION_OF_TYPE ? implicitConversion(name) : 'CVar'), [
			text ? textOperand(x, source, v.expr) : v.expr,
			...(name === 'Date' && v.type.kind === 'scalar' && isNumber(v.cat) ? [str('typed')] : []),
		]);
	// Error 94 for a Null.
	if (source && mayBeNull(x.ctx.bound, source)) {
		if (name === 'Boolean') return call(x.helper('asBoolean'), [variantExpr(x, source)]);
		return convert();
	}
	const literal = enumLiteral(x.ctx.bound, x.ctx.types, v.expr, target);
	if (literal !== v.expr) return literal;
	if (v.type.kind === 'scalar' && v.type.enumName === null && v.type.name === name) return v.expr;
	if (wideNumber(v.type)) return convert();
	if (name in WIDTH && fitsLiteral(source, name)) return v.expr;
	switch (name) {
		case 'Byte':
		case 'Integer':
		case 'Long':
		case 'LongLong':
		case 'LongPtr': {
			if (v.cat !== 'int' || v.type.kind !== 'scalar') return convert();
			const from = v.type.enumName !== null ? 'Long' : v.type.name;
			const narrower = (WIDTH[name] ?? 4) < (WIDTH[from] ?? 4);
			return narrower ? convert() : v.expr;
		}
		case 'Single':
			return v.cat === 'int' && v.type.kind === 'scalar' && v.type.name !== 'Long'
				? v.expr
				: convert();
		case 'Double':
			return v.cat === 'int' || v.cat === 'float' ? v.expr : convert();
		case 'Currency':
		case 'Decimal':
			return v.cat === 'int' ? v.expr : convert();
		case 'String':
			return v.cat === 'string' ? v.expr : convert();
		case 'Boolean':
			return v.cat === 'boolean' ? v.expr : convert();
		case 'Date':
			return v.cat === 'date' ? v.expr : convert();
		default:
			return convert();
	}
}

/**
 * The value a Let (`x = v`, `a(i) = v`, `obj.P = v`, `F = v`) stores into a place of type
 * `target`. An object is read through its default member first, as VBA does (`asVariant`, error
 * 438 when it has none); then the value is coerced like any other.
 */
export function coerceLet(
	x: ExpressionTranslator,
	e: Expression,
	target: StaticType,
	place?: Expression,
): Expr {
	const cur = currencyValue(x, e, target);
	if (cur) return cur;
	if (target.kind === 'array' && isByteArray(target)) {
		const args = [x.expr(e)];
		if (target.fixed) args.push(lit('true'));
		else if (place?.kind === 'Name' && x.ctx.bound.binding(place)?.kind === 'param')
			args.push(x.expr(place));
		return call(x.helper('asByteArray'), args);
	}
	const source = x.typeOf(e);
	if (target.kind === 'array' && source.kind === 'variant' && !x.calls.fromHost(e)) {
		const of = target.element;
		const type =
			of.kind === 'scalar'
				? of.name
				: of.kind === 'variant'
					? 'Variant'
					: of.kind === 'object'
						? 'Object'
						: null;
		if (type) return call(x.helper('asArray'), [x.expr(e), str(type)]);
	}
	if (target.kind === 'variant' && source.kind !== 'object') {
		const result = variantExpr(x, e);
		if (source.kind !== 'array' && source.kind !== 'variant') return result;
		// Code that has only the Variant can store another object in an element.
		const classes =
			source.kind === 'array' && x.ctx.facts.setsElements ? declaredClasses(x, source.element) : [];
		return call(x.helper('copyArray'), [result, ...classes]);
	}
	const v = x.value(e);
	const letValue =
		v.type.kind === 'object' && (target.kind === 'variant' || target.kind === 'scalar')
			? readDefaultMember(x, v, v.type)
			: v;
	const value = coerce(x, letValue, target, e);
	return target.kind === 'variant' &&
		(letValue.type.kind === 'array' || letValue.type.kind === 'variant')
		? call(x.helper('copyArray'), [value])
		: value;
}

function readDefaultMember(x: ExpressionTranslator, v: TExpr, type: ObjectType): TExpr {
	const member = defaultMemberOf(x, type);
	const read = call(x.helper(LET_VARIANT), member === undefined ? [v.expr] : [v.expr, str(member)]);
	return { expr: read, type: VARIANT, cat: categoryOf(VARIANT), source: v.source };
}

/**
 * The TypeScript name of the default member of a class of the project (`''` when it has none), or
 * undefined for any other object type (`Object`, a host class), whose default is found at run time.
 */
function defaultMemberOf(x: ExpressionTranslator, t: ObjectType): string | undefined {
	const module = t.classModule ? x.ctx.bound.module(t.classModule) : undefined;
	if (!module?.perInstance) return undefined;
	const group = module.defaultMember;
	const proc = group?.forAccess('get');
	if (!group || !proc) return '';
	return accessorForm(group, proc, (n) => x.ctx.valueName(n), x.ctx.generated(module.name)).name;
}

/** The same rules apply to ordinary assignments and direct function returns. */
export function basicStore(
	x: ExpressionTranslator,
	s: AssignmentStatement,
	type: StaticType,
): Expr | undefined {
	const { module, bound } = x.ctx;
	if (!module.basic || s.assignment !== 'Let') return;
	// Determine the storage type even for an explicit Let so the reverse writer
	// can keep that keyword on a Variant store.
	const mode = basicAssignment(
		module,
		s.explicitLet ? { ...s, explicitLet: false } : s,
		bound.binding(s.target),
		bound.invocation(s.target),
	);
	if (!mode || (s.explicitLet && mode === 'object')) return;
	const source = x.typeOf(s.value);
	const member = s.explicitLet && source.kind === 'object' ? defaultMemberOf(x, source) : undefined;
	return call(x.helper('basicValue'), [
		x.coerced(s.value, type),
		str(s.explicitLet ? 'let' : mode),
		...(member !== undefined ? [str(member)] : []),
	]);
}

/** The classes a variable of an object type may hold: its class and those that implement it. */
export function declaredClasses(x: ExpressionTranslator, type: StaticType): Expr[] {
	if (type.kind !== 'object' || type.className === null) return [];
	const { ctx } = x;
	const target = type.classModule === null ? undefined : ctx.bound.module(type.classModule);
	if (target)
		return target.kind === 'class' || target.kind === 'form'
			? ctx.bound.modules
					.filter((m) => m === target || m.implements.includes(target))
					.map(({ name }) => (ctx.isOther(name) ? ctx.imports.fromModule(name, name) : id(name)))
			: [];
	return type.className.toLowerCase() === 'collection' ? [x.helper('Collection')] : [];
}

/**
 * The classes an object from `source` has to be one of to be held as a `target`: none when any
 * object will do, or when the type of `source` says that it is one.
 */
export function checkedClasses(
	x: ExpressionTranslator,
	source: Expression,
	target: StaticType,
): Expr[] {
	const from = x.typeOf(source);
	if (target.kind !== 'object' || x.calls.fromHost(source)) return [];
	if (from.kind === 'object' && from.className !== null) {
		const [of, to] = [from, target].map((t) => t.classModule && x.ctx.bound.module(t.classModule));
		if (from.className.toLowerCase() === target.className?.toLowerCase()) return [];
		if (of && to && of.implements.includes(to)) return [];
	} else if (from.kind !== 'variant' && from.kind !== 'object') return [];
	return declaredClasses(x, target);
}

/** Preserve Set explicitly when the emitted types cannot distinguish it from a Let. */
export function storeReference(
	x: ExpressionTranslator,
	source: Expression,
	target: StaticType,
	value: Expr,
	variant = false,
): Expr {
	const from = x.typeOf(source);
	const classes = checkedClasses(x, source, target);
	if (classes.length > 0) return call(x.helper('setReference'), [value, ...classes]);
	// A value that is no object at all is refused (424, or 13 for a declared Variant).
	const valued = from.kind === 'scalar' || from.kind === 'array';
	return (target.kind === 'variant' || (target.kind === 'object' && !x.calls.fromHost(source))) &&
		(from.kind === 'variant' || valued)
		? call(x.helper('setReference'), variant ? [value, str('Variant')] : [value])
		: present(value);
}
