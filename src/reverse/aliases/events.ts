// What following a program notes: the changes of arrays, and where the ways through it go.
import type * as B from '@babel/types';
import type { Heap, Holder, Value } from './heap';

/** Where a statement of the function being followed stands. */
export interface Site {
	readonly statement: B.Node;
	/** The list it is in, or the arrow function whose value it is. */
	readonly list: B.Statement[] | null;
	readonly owner: B.Node;
	readonly key: string;
	/** Whether what is changed is in a part that runs before the statement goes on (a test). */
	readonly part: string | null;
}

/** One change of an array. */
export interface Change {
	readonly node: B.Node;
	readonly site: Site;
	/** Whether the function itself makes it, not one that it calls. */
	readonly direct: boolean;
	/** `b.items` for a change of `b.getItems()`. */
	instead: { readonly target: B.Expression; readonly path: B.Expression } | null;
	/** Whether it changed another array each time: `instead` would then name only one of them. */
	isVaried: boolean;
	/** By holder: the statement that shows it the change, or null when there is none. */
	readonly repairs: Map<string, B.Statement | null>;
	/** The holders that are read, or live on, without it. */
	readonly needed: Set<string>;
	/** What the holder is, for the diagnostic. */
	readonly names: Map<string, string>;
	/** The arrays it is of. */
	readonly touched: Set<string>;
	/** Loops and callbacks that must count, for a path to the item they are at. */
	readonly counted: Set<B.Node>;
}

export type State = Heap<Change>;

export interface Frame {
	readonly fn: B.Node;
	readonly returns: { state: State; value: Value }[];
	readonly self: Holder | null;
	/** Which call it runs for: what it makes is not what another call of it makes. */
	readonly at: string;
}

export interface Jumps {
	readonly label: string | null;
	readonly loop: boolean;
	readonly breaks: State[];
	readonly continues: State[];
}

export const DEPTH = 4;
export const STEPS = 400_000;
export const ROOT = 'root';

const bareType =
	/^(?:ParenthesizedExpression|TS(?:As|NonNull|Satisfies)Expression|TSTypeAssertion)$/;
export const plain = (e: B.Node): B.Node =>
	bareType.test(e.type) ? plain((e as B.ParenthesizedExpression).expression) : e;

/** A place by its names: every item of a list is one. */
export const pathOf = (node: string): string =>
	node.replace(/'$/, '').replace(/\.(?:x:.*?;[^.]*|k:\d+|last|e:\d+|\*)(?=\.|$)/g, '.*');
