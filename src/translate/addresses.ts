// VarPtr and StrPtr. `VarPtr(x)` takes a reference to the storage; `StrPtr(s) = 0`, the test for a
// cancelled InputBox, reads the text with the null string, and any other StrPtr also names the
// place, so that two reads of one variable give one address.
import type { Expression, Span } from 'vba-interpreter/lang';
import { call, str, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { mayHoldNull, nullableText } from './null-text';

const EMPTY_IS_NULL = str('empty');

/** Whether a reference is a temporary: `ref(value)`, which no variable is behind. */
const isTemporary = (x: ExpressionTranslator, e: Expression, r: Expr): boolean =>
	r.kind === 'call' &&
	r.callee.kind === 'id' &&
	/^(?:vba\d*_)?ref$/.test(r.callee.name) &&
	x.typeOf(e).kind !== 'array';

/** A VarPtr or StrPtr call, or undefined for any other function. */
export function addressCall(
	x: ExpressionTranslator,
	name: string,
	e: Expression | null | undefined,
	node: { readonly span: Span },
): Expr | undefined {
	if (!e || (name !== 'VarPtr' && name !== 'StrPtr')) return undefined;
	const { bag, facts } = x.ctx;
	const source = x.sourceText(node).trim();
	if (name === 'VarPtr') {
		const place = x.calls.args.refs.reference(e, undefined, facts.nullText.reads(e));
		if (isTemporary(x, e, place))
			bag.warning(
				'semantics',
				`${source}: the operand is a value, not a variable, an array element or a record field, so every call gives a new address`,
				node.span,
			);
		return call(x.helper('VarPtr'), [place]);
	}
	const text = nullableText(x, e);
	const how: Expr[] = [];
	if (!facts.addresses.zeroTests.has(node as Expression)) {
		const nullable = facts.nullText.reads(e);
		const place = x.calls.args.refs.reference(e, undefined, nullable);
		if (!isTemporary(x, e, place) && e.kind !== 'Paren') how.push(place);
	}
	if (!text && mayHoldNull(x, e)) {
		bag.warning(
			'semantics',
			`${source}: a default member and a member of an interface do not keep the null string apart from ""; an empty string here counts as null`,
			node.span,
		);
		how.push(EMPTY_IS_NULL);
	}
	// A Variant read from an object is a copy, whose null string is an empty one.
	const copied = !text && facts.nullText.isCopy(e);
	const value = copied ? call(x.helper('asString'), [x.expr(e)]) : (text ?? x.expr(e));
	return call(x.helper('StrPtr'), [value, ...how]);
}
