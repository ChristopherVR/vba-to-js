// `box.items[0] = 9` in hand-written TypeScript. VBA gives a copy of an array that is a member of
// another object or an item of a Dictionary, so `box.items(0) = 9` changes a copy that nothing
// keeps: the array is taken out, changed and put back.
import type * as B from '@babel/types';
import type { ExpressionWriter } from './expressions';
import { VARIANT, listType } from './types';

export interface HeldElement {
	/** The element of the copy. */
	readonly target: B.MemberExpression;
	/** Puts the copy back. */
	readonly after: string;
}

/** The copy to store an element in, when its array is not a variable. */
export function heldElement(x: ExpressionWriter, target: B.Node): HeldElement | null {
	if (!x.ctx.handwritten || target.type !== 'MemberExpression' || !target.computed) return null;
	const array = arrayOf(x, target);
	if (!array) return null;
	const place = x.sub.collections.place(array) ?? x.text(array);
	// A variable, or a field of the object itself, is changed where it is.
	if (/^[A-Za-z_]\w*$/.test(place)) return null;
	const type = x.kindOf(array);
	const known = !!type && (type.array || !!type.list);
	const copy = x.temp('items', type?.list ? type : listType(VARIANT));
	const { support } = x.ctx.generated;
	x.before(() =>
		x.st.emit(known ? `${copy} = ${place}` : `${support.call('LetAny')} ${copy}, ${place}`),
	);
	const name = x.alias(copy, type ?? listType(VARIANT));
	return {
		target: replaced(target, array, name),
		// What is no array after all is an object, which both name.
		after: known ? `${place} = ${copy}` : `If IsArray(${copy}) Then ${place} = ${copy}`,
	};
}

/** The array at the bottom of `a[i][j]`, unless it is an object. */
function arrayOf(x: ExpressionWriter, target: B.MemberExpression): B.Expression | null {
	for (let at = target; ;) {
		const { object } = at;
		if (object.type === 'Super') return null;
		const t = x.kindOf(object);
		if (t?.dict || t?.object || x.classOf(object)) return null;
		if (object.type !== 'MemberExpression') return null;
		if (!object.computed) return object;
		// An array in a Dictionary: its item is the place.
		if (x.kindOf(object.object)?.dict) return object;
		at = object;
	}
}

function replaced(e: B.MemberExpression, from: B.Expression, to: B.Expression): B.MemberExpression {
	if (e.object === from) return { ...e, object: to };
	return { ...e, object: replaced(e.object as B.MemberExpression, from, to) };
}
