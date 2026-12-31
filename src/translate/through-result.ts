// A store to a procedure without a setter for it: `F = v` and `obj.Items("a") = v` assign to what
// the function or Property Get returns, an element or the default member of its result.
import type { AssignmentStatement, Expression } from 'vba-interpreter/lang';
import { VARIANT, type PropertyGroup } from 'vba-interpreter/semantic';
import { call, id, str, type Expr } from '../ts/ast';
import { coerceLet } from './coerce';
import type { ExpressionTranslator } from './expressions';
import { reachedMark } from './reached';

/** The store, or null when the group has a setter that takes the value. */
export function throughResult(x: ExpressionTranslator, s: AssignmentStatement): Expr | null {
	const { target } = s;
	const callee = target.kind === 'CallOrIndex' ? target.target : target;
	const group = readOnly(x, callee);
	if (!group) return null;
	const getter = group.forAccess('get');
	const set = s.assignment === 'Set';
	const value = set ? x.expr(s.value) : coerceLet(x, s.value, VARIANT);
	if (target.kind === 'CallOrIndex' && getter?.params.length === 0)
		return call(x.helper('vbStoreIndex'), [
			x.expr(callee),
			str(''),
			str((set ? 'set' : 'let') + reachedMark(x, getter.returnType ?? VARIANT)),
			...x.calls.args.late(target.args),
			value,
		]);
	if (set) return null;
	// A result that is no object takes nothing, or raises error 451 when a property gave it.
	const from = str(group.method ? 'result' : 'property');
	const result = getter?.returnType?.kind === 'object' ? [] : [id('undefined'), from];
	return call(x.helper('vbLetDefault'), [x.expr(target), value, ...result]);
}

/** The procedure a target names, when it can only be read. */
function readOnly(x: ExpressionTranslator, callee: Expression): PropertyGroup | null {
	if (callee.kind !== 'Name' && callee.kind !== 'MemberAccess') return null;
	const b = x.ctx.bound.binding(callee);
	const group =
		b?.kind === 'procedure'
			? b.group
			: b?.kind === 'member' && callee.kind === 'MemberAccess'
				? x.ctx.facts.interfaceGroup(callee)
				: undefined;
	if (!group || group.forAccess('let') || group.forAccess('set')) return null;
	return group.forAccess('get') ? group : null;
}
