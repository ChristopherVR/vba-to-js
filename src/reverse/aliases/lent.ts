// Arguments that a function changes and that are no variables: `grow(box.items, 5)`. VBA passes a
// copy of the array of a field or an item, so the call is written with a variable that goes back.
import type * as B from '@babel/types';

interface Lending {
	lent?: readonly number[];
}

/** The arguments of a call that are stored back after it, by their place. */
export const lentBy = (e: B.Node): readonly number[] => (e as Lending).lent ?? [];

/** Says that an argument is stored back after the call; false when it is already. */
export function lend(e: B.Node, index: number): boolean {
	const known = lentBy(e);
	if (known.includes(index)) return false;
	(e as Lending).lent = [...known, index];
	return true;
}

/** Whether a node is an argument of a call that is stored back. */
export const isLentTo = (call: B.Node, arg: B.Node): boolean =>
	'arguments' in call && lentBy(call).some((i) => (call.arguments as B.Node[])[i] === arg);
