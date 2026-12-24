// What Office reads last (conformance case evaluation_order). While an argument, an operand or an
// index still calls a procedure, a plain variable is not read yet: `Take n, Next()` passes the `n`
// that Next left behind. The calls of a list run in order first; then variables, and expressions
// made only of them, are worked out.
import type { BinaryExpression, Expression } from 'vba-interpreter/lang';
import { isVariant, type BoundProgram, type StaticType } from 'vba-interpreter/semantic';
import { sizeType } from './declared-length';
import { CODE, runsOf } from './runs-code';

type Operand = Expression | null | undefined;

/** Functions that are operators to the compiler, not calls into the library. */
const OPERATORS: ReadonlySet<string> = new Set(
	'CBool CByte CCur CDate CDbl CDec CInt CLng CLngLng CLngPtr CSng CStr CVar Abs Int Fix Sgn Len LenB'.split(
		' ',
	),
);
const LITERALS = /^(?:Number|String|Date|Boolean|Nothing|Empty|Null)Literal$/;

/** Whether evaluating one of `list` runs a procedure or a host's code. */
export const callsCode = (bound: BoundProgram, list: readonly Operand[]): boolean =>
	list.some((e) => e != null && runsOf(bound, e) === CODE);

/** A variable, a record's field or an element of a declared array: read without running code. */
export function isPlain(bound: BoundProgram, e: Expression): boolean {
	const b = bound.binding(e);
	switch (e.kind) {
		case 'Name':
			if (b?.kind === 'variable') return !b.symbol.isNew;
			return b?.kind === 'param' || b?.kind === 'implicit' || b?.kind === 'result';
		case 'MemberAccess':
			if (b?.kind === 'variable') return b.symbol.scope === 'module' && !b.symbol.isNew;
			if (b?.kind !== 'udtField' || b.field.isNew) return false;
			return e.object === null || isPlain(bound, e.object);
		case 'CallOrIndex':
			return (
				bound.invocation(e)?.kind === 'index' &&
				isPlain(bound, e.target) &&
				e.args.every((a) => a.value && isWorkedOut(bound, a.value))
			);
		default:
			return false;
	}
}

/** The operands of an expression the compiler works out itself, null for any other. */
function operandsOf(bound: BoundProgram, e: Expression): readonly Expression[] | null {
	switch (e.kind) {
		case 'Paren':
			return [e.expression];
		case 'Unary':
			return [e.operand];
		case 'Binary':
			return e.operator === 'Is' ? null : [e.left, e.right];
		case 'CallOrIndex': {
			const inv = bound.invocation(e);
			const given = e.args.map((a) => a.value);
			const inPlace =
				(inv?.kind === 'library' && OPERATORS.has(inv.entry.name)) ||
				(inv?.kind === 'index' && isPlain(bound, e.target));
			return inPlace && given.every((a) => a !== null) ? (given as Expression[]) : null;
		}
		default:
			return null;
	}
}

/** Made of variables, constants and operators alone. Depth is bounded by the parser's nesting. */
export function isWorkedOut(bound: BoundProgram, e: Expression): boolean {
	if (LITERALS.test(e.kind) || isPlain(bound, e) || sizeType(bound, e)) return true;
	const kind = bound.binding(e)?.kind;
	if (kind === 'const' || kind === 'enumMember' || kind === 'libraryConstant') return true;
	return operandsOf(bound, e)?.every((o) => isWorkedOut(bound, o)) ?? false;
}

/** Whether an operand is declared as an object, whose default member is read where it stands. */
const readsObject = (bound: BoundProgram, e: Expression): boolean =>
	operandsOf(bound, e)?.some((o) => bound.typeOf(o).kind === 'object' || readsObject(bound, o)) ??
	false;

/** Whether every value in an expression made of variables has a declared type. */
const isTyped = (bound: BoundProgram, e: Expression): boolean =>
	!isVariant(bound.typeOf(e)) && (operandsOf(bound, e)?.every((o) => isTyped(bound, o)) ?? true);

const nameOf = (t: StaticType): string => (t.kind === 'scalar' ? t.name : '');

/** Whether an operator on two declared types is worked out in Double. */
function inDouble(operator: string, left: StaticType, right: StaticType): boolean {
	if (operator === '/' || operator === '^') return true;
	if (!/^(?:[-+*=<>]|<>|<=|>=)$/.test(operator)) return false;
	const names = [nameOf(left), nameOf(right)];
	if (names.includes('Currency') || names.every((n) => n === 'String')) return false;
	return names.some((n) => n === 'Double' || n === 'Single' || n === 'Date' || n === 'String');
}

/** Whether the left operand is read only after a call in the right one. */
export function leftWaits(bound: BoundProgram, e: BinaryExpression): boolean {
	if (e.operator === 'Is' || !callsCode(bound, [e.right])) return false;
	let left = e.left;
	while (left.kind === 'Paren') left = left.expression;
	const lt = bound.typeOf(e.left);
	const rt = bound.typeOf(e.right);
	// A Variant and a String are handed to the operator where they are stored.
	if (isPlain(bound, left) && (isVariant(lt) || nameOf(lt) === 'String')) return true;
	if (isVariant(lt) || isVariant(rt) || !inDouble(e.operator, lt, rt)) return false;
	return isWorkedOut(bound, left) && isTyped(bound, left);
}

/** The outermost parts of `e` that call something, in order. */
export function callsIn(bound: BoundProgram, e: Expression, out: Expression[] = []): Expression[] {
	if (isWorkedOut(bound, e)) return out;
	const operands = operandsOf(bound, e);
	if (!operands) out.push(e);
	else for (const o of operands) callsIn(bound, o, out);
	return out;
}

/** `place` passes a variable itself, `late` takes a value, `now` evaluates where it stands. */
export type Reads = 'place' | 'late' | 'now';

/**
 * For each item of a list, whether it is evaluated where it stands (`run`), after every call of the
 * list (`wait`), or after it but for the calls in it, which run where it stands. Null when nothing
 * waits.
 */
export type Waits = readonly ('run' | 'wait' | readonly Expression[])[];

/**
 * Whether the last item that calls something waits for its own calls as well (`e + Inc(e)`):
 * `printed`, always, in the lists of Print and Write; `argument` when two are given and another
 * parameter comes after it; `apart` never, in InStr and StrComp.
 */
export type ListKind = 'printed' | 'argument' | 'apart';

const APART: ReadonlySet<string> = new Set(['InStr', 'InStrB', 'StrComp']);

/** Stands for a parameter that follows the others: a ParamArray, or the value of a Property Let. */
export const FOLLOWS = { source: null, reads: 'now' } as const;

/** The kind of the arguments of the library function `name`. */
export const argumentsOf = (name: string): ListKind => (APART.has(name) ? 'apart' : 'argument');

export function waiting(
	bound: BoundProgram,
	items: readonly { readonly source: Operand; readonly reads: Reads }[],
	kind: ListKind = 'argument',
): Waits | null {
	let last = items.length - 1;
	while (last >= 0 && !callsCode(bound, [items[last]?.source])) last--;
	if (last < 0) return null;
	const own =
		kind === 'printed' ||
		(kind === 'argument' &&
			last < items.length - 1 &&
			items.some(({ source }, i) => source && i !== last));
	const out = items.map(({ source: e, reads }, i): Waits[number] => {
		if (!e || i > last || (i === last && (!own || readsObject(bound, e))) || reads === 'now')
			return 'run';
		if (reads === 'place' ? isPlain(bound, e) : isWorkedOut(bound, e)) return 'wait';
		const inner = reads === 'late' ? callsIn(bound, e) : [];
		return inner.length > 0 && inner[0] !== e ? inner : 'run';
	});
	return out.every((w) => w === 'run') ? null : out;
}
