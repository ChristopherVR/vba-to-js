// VarPtr and StrPtr. `VarPtr(x)` takes a reference to the storage; `StrPtr(s) = 0`, the test for a
// cancelled InputBox, reads the text with the null string, and any other StrPtr also names the
// place, so that two reads of one variable give one address.
import type { Expression, Span } from 'vba-interpreter/lang';
import { call, str, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { nullableText } from './null-text';

const EMPTY_IS_NULL = str('empty');

/** Whether an expression reads storage, or calls a member, that may have held the null string. */
function mayHoldNull(x: ExpressionTranslator, e: Expression): boolean {
	const { bound } = x.ctx;
	const t = x.typeOf(e);
	if (t.kind === 'scalar' && (t.name !== 'String' || t.fixedLength)) return false;
	switch (e.kind) {
		case 'Paren':
			return mayHoldNull(x, e.expression);
		case 'CallOrIndex':
			return bound.invocation(e)?.kind !== 'library';
		case 'DictionaryAccess':
			return true;
		case 'Name':
		case 'MemberAccess': {
			const b = bound.binding(e);
			if (b?.kind === 'const') return b.symbol.value.kind === 'Name';
			return b?.kind !== 'libraryConstant' && b?.kind !== 'libraryFunction';
		}
		default:
			return false;
	}
}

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
		const place = x.calls.args.reference(e, facts.nullText.reads(e));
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
		const place = x.calls.args.reference(e, nullable);
		if (!isTemporary(x, e, place) && e.kind !== 'Paren') how.push(place);
	}
	if (!text && mayHoldNull(x, e)) {
		bag.warning(
			'semantics',
			`${source}: only String variables, parameters and results of standard module functions keep the null string apart from ""; an empty string here counts as null`,
			node.span,
		);
		how.push(EMPTY_IS_NULL);
	}
	return call(x.helper('StrPtr'), [text ?? x.expr(e), ...how]);
}
