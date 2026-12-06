// The items of a print list (`Debug.Print` and `Print #`) as the runtime's print parts: values,
// `Spc(n)`, `Tab(n)` and the `;` and `,` separators. The runtime lays them out (print zones,
// number spacing) the same way for the Immediate window and for a file.
import type { OutputItem } from 'vba-interpreter/lang';
import { lit, rtCall } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import type { Lowering } from '../lowering';

export function outputParts(L: Lowering, items: readonly OutputItem[]): JsExpr[] {
	const parts: JsExpr[] = [];
	for (const item of items) {
		if (item.form === 'spc') parts.push(rtCall('pspc', item.value ? L.raw(item.value, 3) : lit(0)));
		else if (item.form === 'tab') {
			parts.push(rtCall('ptab', item.value ? L.raw(item.value, 3) : lit(undefined)));
		} else if (item.value) parts.push(rtCall('pv', L.simpleValue(item.value)));
		if (item.separator) parts.push(rtCall('psep', lit(item.separator === ';')));
	}
	return parts;
}
