// `grow(box.items, 5)`, where `grow` changes the array it gets. VBA passes the array of a field, of
// an item or of a variable that closures share as a copy, so it is taken into a variable, passed and
// stored back:
//
//   items = box.items
//   result = grow(items, 5)
//   box.items = items
import type * as B from '@babel/types';
import { lentBy } from '../aliases/lent';
import type { ExpressionWriter } from '../expressions';
import { overlap } from '../order/effects';
import { atom, type Out } from '../syntax';
import { listType } from '../types';

export class LentArrays {
	constructor(private readonly x: ExpressionWriter) {}

	/** The call as a value; null for one that changes no such argument. */
	call(e: B.CallExpression): Out | null {
		if (!this.isLending(e)) return null;
		const { x } = this;
		const type = x.kindOf(e);
		let out: Out = atom('Empty');
		x.before(() => {
			this.write(e, (call) => {
				const result = x.temp('result', type);
				x.st.emit(x.store(result, call, x.text(call), type));
				out = atom(result);
			});
		});
		return out;
	}

	/** The call as a statement, or null. */
	statement(e: B.CallExpression): string[] | null {
		if (!this.isLending(e)) return null;
		this.x.before(() => {
			this.write(e, (call) => {
				for (const line of this.x.st.simple.lines(call)) this.x.st.emit(line);
			});
		});
		return [];
	}

	private isLending(e: B.CallExpression): boolean {
		return lentBy(e).length > 0;
	}

	private write(e: B.CallExpression, run: (call: B.CallExpression) => void): void {
		const { x } = this;
		const lent = lentBy(e);
		const args = [...(e.arguments as B.Expression[])];
		const places = lent.map((i) => args[i] as B.Expression);
		const { order } = x;
		let { callee } = e;
		// `a.fill(xs).fill(xs)`: the object is there before the array is taken.
		if (callee.type === 'MemberExpression' && callee.object.type !== 'Super')
			if (order.changesAnything(callee.object))
				callee = { ...callee, object: order.hold(callee.object) };
		// What the other arguments do comes first: it can change an item of the array.
		args.forEach((a, i) => {
			if (lent.includes(i) || !order.changesAnything(a)) return;
			if (places.some((p) => overlap(order.writesOf(a), order.placesOf(p))))
				x.unsupported(a, 'An argument that replaces an array which the same call changes');
			args[i] = order.hold(a);
		});
		const back: { depth: number; store: () => void }[] = [];
		for (const i of lent) {
			const place = x.sub.collections.json.settled(args[i] as B.Expression) as B.Expression;
			const items = x.temp('items', listType());
			x.st.emit(`${items} = ${x.text(place)}`);
			args[i] = x.alias(items, x.kindOf(place) ?? listType());
			const store = (): void => {
				for (const line of x.sub.collections.json.returned(place, items)) x.st.emit(line);
			};
			back.push({ depth: depthOf(place), store });
		}
		run({ ...e, callee, arguments: args, lent: [] } as B.CallExpression);
		// `last(o.rows[1], o.rows)`: the list first, or it would take back what its item was given.
		for (const { store } of back.sort((a, b) => a.depth - b.depth)) store();
	}
}

/** How many members lead to a place: a list has fewer than its items. */
const depthOf = (e: B.Node): number =>
	e.type === 'MemberExpression'
		? 1 + depthOf(e.object)
		: e.type === 'TSNonNullExpression' ||
			  e.type === 'TSAsExpression' ||
			  e.type === 'ParenthesizedExpression'
			? depthOf(e.expression)
			: 0;
