// The null string. VBA tells `vbNullString`, an unassigned String and a cancelled InputBox from ""
// only through StrPtr, so an ordinary String is a plain `string`. In a project that takes the
// StrPtr of a String variable, that variable, and the variables, parameters and function results
// it gets its text from, are `NullableString`: null stands for the null string, and any other
// read of them is `name ?? ''`. So are fields. An array of Strings and a Variant keep their types
// and hold the null string themselves: `nullText(place)` asks for it, `nullVariant(text)` puts it
// in a Variant.
import type { Expression } from 'vba-interpreter/lang';
import { VARIANT } from 'vba-interpreter/semantic';
import { call, id, lit, str, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { isString, mayBeVariant, type TextSlot } from './null-facts';

/** `name ?? ''`: the text of a place that can hold the null string. */
export const plainText = (place: Expr): Expr => ({
	kind: 'binary',
	op: '??',
	left: place,
	right: str(''),
});

/** Whether an index reads an element, where a call gives a Variant that keeps the null string. */
const isElement = (
	x: ExpressionTranslator,
	e: Expression,
): e is Extract<Expression, { kind: 'CallOrIndex' }> =>
	e.kind === 'CallOrIndex' && x.ctx.bound.invocation(e)?.kind !== 'call';

/** What `nullText` and `nullVariant` ask: a Variant, or an array and the indices of an element. */
function held(x: ExpressionTranslator, e: Expression): Expr[] {
	if (!isElement(x, e)) return [x.place(e)];
	const isArray = x.typeOf(e.target).kind === 'array';
	const indices = e.args.map(({ value }) =>
		value ? (isArray ? x.long(value) : x.coerced(value, VARIANT)) : id('undefined'),
	);
	return [x.expr(e.target), ...indices];
}

/** The null string or the text an expression gives, where it can give the null string. */
export function nullableText(x: ExpressionTranslator, e: Expression): Expr | undefined {
	if (e.kind === 'Paren') return nullableText(x, e.expression);
	if (x.ctx.facts.nullText.reads(e)) return x.place(e);
	if (x.ctx.facts.nullText.holds(e)) return call(x.helper('nullText'), held(x, e));
	if (x.ctx.facts.nullText.holdsLate(e)) return call(x.helper('nullText'), [x.expr(e)]);
	const { bound } = x.ctx;
	if (e.kind === 'CallOrIndex') {
		const inv = bound.invocation(e);
		// These pass the null string on.
		const passed =
			inv?.kind === 'library' && /^(CStr|CVar)$/.test(inv.entry.name)
				? inv.site.params[0]?.expression
				: undefined;
		if (passed) return nullableText(x, passed);
		if (inv?.kind === 'library' && inv.entry.name === 'InputBox') {
			const asked = x.expr(e);
			if (asked.kind === 'call') return call(x.helper('InputBoxText'), asked.args);
		}
		return undefined;
	}
	if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return undefined;
	const b = bound.binding(e);
	return b?.kind === 'libraryConstant' && b.entry.name === 'vbNullString'
		? x.helper('NullString')
		: undefined;
}

/** Whether an expression reads storage, or calls a member, that may have held the null string. */
export function mayHoldNull(x: ExpressionTranslator, e: Expression): boolean {
	const { bound } = x.ctx;
	const t = x.typeOf(e);
	if (t.kind !== 'variant' && !isString(t)) return false;
	switch (e.kind) {
		case 'Paren':
			return mayHoldNull(x, e.expression);
		case 'CallOrIndex': {
			const inv = bound.invocation(e);
			if (inv?.kind === 'library') {
				// A String keeps the null string; IIf, Choose and Switch give a copy, which does not.
				const arg = inv.site.params[0]?.expression;
				return /^(CStr|CVar)$/.test(inv.entry.name) && !!arg && mayHoldNull(x, arg);
			}
			if (x.calls.fromHost(e)) return false;
			if (inv?.kind === 'member') return x.ctx.facts.nullText.lateSlots(e).length > 0;
			// What an object gives for `o(1)`: an item of a Collection or a Dictionary is a copy.
			return inv?.kind !== 'dynamic' || x.ctx.facts.nullText.defaultMayBeNull(e.target);
		}
		case 'DictionaryAccess':
			return x.ctx.facts.nullText.defaultMayBeNull(e.object ?? e);
		case 'Name':
		case 'MemberAccess': {
			const b = bound.binding(e);
			switch (b?.kind) {
				case 'const':
					return b.symbol.value.kind === 'Name';
				case 'libraryConstant':
					return b.entry.name === 'vbNullString';
				case 'libraryFunction':
				case 'errMember':
				case 'enumMember':
					return false;
				case 'dynamic':
					// Without Option Explicit an undeclared name is a variable.
					return !x.ctx.module.options.explicit;
				case 'member':
					// A Variant of an object is copied when it is read.
					return x.ctx.facts.isField(e)
						? isString(x.typeOf(e))
						: x.ctx.facts.nullText.lateSlots(e).length > 0;
				default:
					return !x.calls.fromHost(e);
			}
		}
		default:
			return false;
	}
}

/**
 * The value stored into a slot, where the slot can hold the null string and the value give it.
 * A value from a place that does not keep the null string is reported: it arrives as text.
 */
export function nullableStore(
	x: ExpressionTranslator,
	slot: TextSlot | null | undefined,
	value: Expression,
): Expr | undefined {
	if (!slot) return undefined;
	if (!x.ctx.facts.nullText.keeps(slot)) return undefined;
	if (mayBeVariant(slot.type) || x.typeOf(value).kind === 'array') return undefined;
	const text = nullableText(x, value);
	if (!text) warnPlain(x, slot, value);
	// A Variant that holds no text is converted, as by any store into a String.
	return text;
}

/** A value on its way to a Variant, which keeps a null string where the program can ask for it. */
export function nullVariant(x: ExpressionTranslator, e: Expression): Expr | undefined {
	if (!x.ctx.facts.nullText.inVariants || e.kind === 'Paren') return undefined;
	if (x.typeOf(e).kind === 'variant' && !x.ctx.facts.nullText.reads(e))
		return isElement(x, e) && x.ctx.facts.nullText.holds(e)
			? call(x.helper('nullVariant'), held(x, e))
			: undefined;
	const text = nullableText(x, e);
	return text && call(x.helper('nullVariant'), [text]);
}

/** Reports that `slot` receives text from a place where the null string is "". */
export function warnPlain(x: ExpressionTranslator, slot: TextSlot, from: Expression): void {
	if (!mayHoldNull(x, from)) return;
	x.ctx.bag.warning(
		'semantics',
		`${x.sourceText(from).trim()}: the null string is not kept apart from "" here, so StrPtr(${slot.name}) is not 0 for a null string that comes from it`,
		from.span,
	);
}

/** What a variable that can hold the null string starts with. */
export const NULL_TEXT = lit('null');
