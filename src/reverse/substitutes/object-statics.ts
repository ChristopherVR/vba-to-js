// `Object.keys`, `Object.values`, `Object.entries`, `Object.assign`, `Object.freeze` and
// `Object.seal` on an object literal (a Dictionary): its `Keys`, its `Items`, `TsSupport.Entries`,
// `TsSupport.AssignObject`, and the Dictionary itself (it cannot be frozen).
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, PREC, wrap, type Out } from '../syntax';

/** `Object.name(args)` with a VBA form, or null. */
export function objectStatic(
	x: ExpressionWriter,
	e: B.CallExpression,
	name: string,
	args: readonly B.Expression[],
): Out | null {
	const first = args[0];
	if (!first) return null;
	if (name === 'create' && first.type === 'NullLiteral' && args.length === 1)
		return atom(x.ctx.generated.support.call('NewObject') + '()');
	if (x.classOf(first))
		return x.unsupported(e, `Object.${name} of a class instance has no VBA form: name its members`);
	if (name === 'assign' && x.kindOf(first)?.callable)
		return x.unsupported(
			e,
			'Object.assign to a function has no VBA form (a function has no properties of its own): keep them in a class or in variables',
		);
	const o = wrap(x.write(first), PREC.atom);
	switch (name) {
		case 'keys':
			return atom(`${o}.Keys`);
		case 'values':
			return atom(`${o}.Items`);
		case 'entries':
			return atom(`${x.ctx.generated.support.call('Entries')}(${o})`);
		case 'fromEntries':
			return atom(
				`${x.ctx.generated.support.call('FromEntries')}(${x.text(x.sub.inside.walked(first))})`,
			);
		case 'assign': {
			x.ctx.substitute(e, 'Object.assign copies the items of each Dictionary into the first');
			const rest = args.slice(1).map((a) => x.text(a));
			return atom(`${x.ctx.generated.support.call('AssignObject')}(${[o, ...rest].join(', ')})`);
		}
		case 'freeze':
		case 'seal':
			x.ctx.substitute(e, `Object.${name} is left out: a Dictionary cannot be frozen`);
			return atom(o);
		default:
			return null;
	}
}
