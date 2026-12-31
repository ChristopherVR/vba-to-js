// `list(i) = value` on a Collection, whose items cannot be replaced: an object among them takes the
// value, and what any other store raises depends on how the Collection was reached.
import { VbaRuntimeError } from 'vba-interpreter/runtime';

/** Declared `As Collection`, in a Variant, or (without a mark) declared `As Object`. */
type Reached = 'Item' | 'Variant' | '';

/**
 * What a store does: `letItem` and `setVariant` say how the target is declared, too, and `letKey`
 * that a Variant was given `v!key = value`, which works as on an Object.
 */
export type Marked<A extends string> = A | `${A & ('let' | 'set' | 'object')}${Reached | 'Key'}`;

/** `letItem` as `let` and `Item`. */
export function unmarked<A extends string>(how: Marked<A>): { access: A; reached: Reached } {
	const [, access, reached] = /^(.*?)(Item|Variant|Key|)$/.exec(how) as unknown as string[];
	return { access: access as A, reached: (reached === 'Key' ? '' : reached) as Reached };
}

/** Refuses a store before the item is looked for. */
export function checkItemStore(access: string, reached: Reached, indices: number): void {
	if (reached === 'Variant') throw new VbaRuntimeError(438);
	if (reached !== '') return;
	if (access === 'set' && indices > 0) throw new VbaRuntimeError(438);
	if (indices > 1) throw new VbaRuntimeError(450);
}

/** The object that takes the value of a Let, or the error for an item that takes none. */
export function itemTarget<T>(item: T, isObject: boolean, reached: Reached): T {
	if (!isObject) throw new VbaRuntimeError(reached === 'Item' ? 424 : 451);
	if (item === null && reached !== 'Item') throw new VbaRuntimeError(438);
	return item;
}
