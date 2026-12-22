// Stores decided at run time: an element or the default member of a value, and a name only the
// host knows.
import type { Binding } from 'vba-interpreter/semantic';
import { array, arrow, exprStmt, lit, rtCall } from '../../ir/build';
import type { JsExpr, JsStmt } from '../../ir/nodes';
import { ME } from '../context';
import type { LateArguments } from '../expr/args';
import type { Lowering } from '../lowering';
import type { Lowered } from '../repr';

export class ValueStoreLowerer {
	constructor(private readonly L: Lowering) {}

	/** `$.ldef(object, value)`: a Let to a place declared as an object. */
	letDefault(object: JsExpr, value: Lowered | JsExpr): JsStmt {
		const v = 'expr' in value ? this.L.coerce.toValue(value) : value;
		return exprStmt(this.L.settle(rtCall('ldef', object, v)));
	}

	/** `v(args) = value` decided at run time: an array element or a default member. */
	item(
		v: JsExpr,
		{ values, named }: LateArguments,
		value: JsExpr,
		set: boolean,
		basic: boolean,
	): JsStmt[] {
		const names = named ? [named] : [];
		const store = set
			? rtCall('idxSet', v, values, value, ...names)
			: rtCall('idxLet', v, values, value, ...(basic || named ? [lit(basic)] : []), ...names);
		return [exprStmt(this.L.settle(store))];
	}

	/** A name only the host knows, or a variable when it does not. */
	dynamic(
		b: Extract<Binding, { kind: 'dynamic' }>,
		args: LateArguments | null,
		value: JsExpr,
		access: 'let' | 'set' | 'basic',
		basicIndex = false,
	): JsStmt {
		const me = b.document && this.L.ctx.module.hasMe ? ME : lit(null);
		let fallback: JsExpr = lit(null);
		if (b.fallback) {
			const place = this.L.places.variable(b.fallback);
			const v = this.L.ctx.temp('v');
			if (args) {
				const indices = this.L.ctx.temp('indices');
				const names = this.L.ctx.temp('names');
				const held = place.read();
				fallback = arrow(
					[v, indices, names],
					access === 'set'
						? rtCall('idxSet', held, indices, v, names)
						: rtCall('idxLet', held, indices, v, lit(basicIndex), names),
				);
			} else {
				const stored = this.L.coerce.toRepr(
					{ expr: v, repr: { kind: 'value', vt: 12 }, type: b.fallback.type },
					place.repr,
				);
				fallback = arrow([v], [place.write(stored)]);
			}
		}
		return exprStmt(
			this.L.settle(
				rtCall(
					'dynLet',
					me,
					lit(b.name),
					args?.values ?? array([]),
					value,
					fallback,
					lit(access),
					...(args?.named ? [args.named] : []),
				),
			),
		);
	}
}
