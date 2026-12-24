// The items of a print list (`Debug.Print` and `Print #`) as the runtime's print parts: values,
// `Spc(n)`, `Tab(n)` and the `;` and `,` separators. The runtime lays them out (print zones,
// number spacing) the same way for the Immediate window and for a file.
import type { Expression, OutputItem } from 'vba-interpreter/lang';
import { callsCode } from '../../../order/deferred';
import { assign, lit, rtCall, seq } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import type { Lowering } from '../lowering';

/** The items of `Write #`, whose variables are read once every call of the list has run. */
export const writtenValues = (L: Lowering, items: readonly OutputItem[]): JsExpr[] =>
	L.order.list(
		items.flatMap(({ value }) =>
			value ? [{ source: value, reads: 'late' as const, lower: () => L.value(value) }] : [],
		),
		(_, given) => [...given],
		'printed',
	);

export function outputParts(L: Lowering, items: readonly OutputItem[]): JsExpr[] {
	const parts: JsExpr[] = [];
	const printed = items.filter((x) => x.form !== 'spc' && x.form !== 'tab' && x.value);
	const sources = printed.map((x) => x.value);
	const split =
		!L.ctx.module.basic &&
		callsCode(L.ctx.bound, sources.slice(1)) &&
		sources.some((e) => e && L.typeOf(e).kind !== 'scalar');
	// A variable is read once the calls after it have run.
	const values = L.order.list(
		printed.map(({ value }) => ({
			source: value,
			reads: 'late',
			lower: () => (split ? L.value(value as Expression) : L.simpleValue(value as Expression)),
		})),
		(_, given) => [...given],
		'printed',
	);
	if (split) {
		// Every item is there before the default member of the first object is read.
		const held = values.map((value) => {
			const t = L.ctx.declare(L.ctx.temp('item'));
			return { t, set: assign(t, value) };
		});
		held.forEach(({ t }, i) => {
			const type = L.typeOf(printed[i]?.value as Expression);
			values[i] = L.coerce.toValue(L.scalar({ expr: t, repr: { kind: 'value', vt: 12 }, type }));
		});
		values[0] = seq(...held.map((x) => x.set), values[0] as JsExpr);
	}
	for (const item of items) {
		if (item.form === 'spc') parts.push(rtCall('pspc', item.value ? L.raw(item.value, 3) : lit(0)));
		else if (item.form === 'tab') {
			parts.push(rtCall('ptab', item.value ? L.raw(item.value, 3) : lit(undefined)));
		} else if (item.value) parts.push(rtCall('pv', values[printed.indexOf(item)] as JsExpr));
		if (item.separator) parts.push(rtCall('psep', lit(item.separator === ';')));
	}
	return parts;
}
