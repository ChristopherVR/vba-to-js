// Objects in arithmetic and comparisons: `total > limit` compares what the `valueOf` of their class
// gives. VBA would ask for a default member.
import type * as B from '@babel/types';
import { call, member } from '../desugar/rewrite';
import { support, supportName } from '../desugar/support-call';
import type { ExpressionWriter } from '../expressions';
import { vbaIdentifier } from '../own-names';
import { P, type SupportProcedure } from '../support-procedure';
import { isNumber, isString } from '../vba-types';
import { stringOut } from '../syntax';

/** Operators that take numbers, or texts, of objects. */
const COUNTS = /^(?:[-+*/%<>&|^~]|\*\*|[<>]=|<<|>>>?)$/;

/** The classes of the program that have a `valueOf`, by their names in VBA. */
const withValueOf = (x: ExpressionWriter): string[] =>
	[...x.ctx.program.classes.values()].flatMap((c) =>
		c.members.get('valueof')?.kind === 'method' && x.ctx.program.classDeclaration(c.name)
			? [stringOut(vbaIdentifier(c.name)).text]
			: [],
	);

const ownValue = (owners: readonly string[]): SupportProcedure =>
	P(
		[],
		`' What an operation takes of a value: what the valueOf of an object gives.
Public Function OwnValue(ByVal value As Variant) As Variant
	Select Case TypeName(value)
		Case ${owners.join(', ')}: OwnValue = value.valueOf()
		Case Else: If IsObject(value) Then Set OwnValue = value Else OwnValue = value
	End Select
End Function`,
	);

/** What an operation takes of `e`: what its `valueOf` gives, or `e` itself. */
export function operand<T extends B.Node>(x: ExpressionWriter, e: T): T {
	if (e.type === 'PrivateName') return e;
	const cls = e.type === 'ThisExpression' ? x.ctx.info.cls : x.classOf(e);
	if (!cls && supportName(e) === null) {
		const owners = withValueOf(x);
		if (!owners.length || !x.types.isUnknown(e)) return e;
		x.ctx.generated.support.provide('OwnValue', () => ownValue(owners));
		return Object.assign(support('OwnValue', [e]), { loc: e.loc }) as B.Node as T;
	}
	if (cls?.members.get('valueof')?.kind !== 'method') return e;
	const value = call(member(e as B.Node as B.Expression, 'valueOf'));
	return Object.assign(value, { loc: e.loc }) as B.Node as T;
}

/** `operand` for what a number is made of: `(a > b) - (a < b)` counts True as 1, where VBA has -1. */
export function counted<T extends B.Node>(x: ExpressionWriter, e: T): T {
	const own = operand(x, e);
	const t = own === e && x.ctx.handwritten ? x.kindOf(e) : null;
	if (t?.name !== 'Boolean' || t.array || t.list) return own;
	const number = { type: 'UnaryExpression', operator: '+', prefix: true, argument: e, loc: e.loc };
	return number as B.Node as T;
}

/** A number or a text. */
function isSimple(x: ExpressionWriter, e: B.Node): boolean {
	const t = e.type === 'NumericLiteral' || e.type === 'StringLiteral' ? null : x.kindOf(e);
	if (!t) return e.type === 'NumericLiteral' || e.type === 'StringLiteral';
	return (isNumber(t.name) || isString(t)) && !t.array && !t.list && !t.missing;
}

/** An operation with the values of its objects; the operation itself when it has none. */
export function ofValues<T extends B.UnaryExpression | B.BinaryExpression | B.LogicalExpression>(
	x: ExpressionWriter,
	e: T,
): T {
	if (!x.ctx.handwritten) return e;
	// `price == 5`: an object is compared by its value with what is none.
	if ((e.operator === '==' || e.operator === '!=') && e.type === 'BinaryExpression') {
		const [l, r] = [isSimple(x, e.right), isSimple(x, e.left)];
		const left = l ? counted(x, e.left) : e.left;
		const right = r ? counted(x, e.right) : e.right;
		return left === e.left && right === e.right ? e : { ...e, left, right };
	}
	if (!COUNTS.test(e.operator)) return e;
	// (`+` tells by itself whether it adds numbers or joins texts.)
	const of = e.operator === '+' ? operand : counted;
	if (e.type === 'UnaryExpression') {
		const argument = of(x, e.argument);
		return argument === e.argument ? e : { ...e, argument };
	}
	const [left, right] = [of(x, e.left), of(x, e.right)];
	return left === e.left && right === e.right ? e : { ...e, left, right };
}
