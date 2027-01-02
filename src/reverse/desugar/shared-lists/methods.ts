// What the methods of arrays, Maps and Sets do with the values of a list: which cells they join.
import type * as B from '@babel/types';
import { Cell } from './cell';

/** A call of a method: its receiver, its arguments and the node, which makes an array itself. */
export interface MethodCall {
	readonly node: B.Node;
	readonly on: Cell;
	readonly args: readonly Cell[];
	/** What each argument is where it is spread: `push(...more)`. */
	readonly spread: readonly boolean[];
}

export const CHANGES = /^(?:push|unshift|splice|pop|shift|sort|reverse|fill|copyWithin)$/;
const SAME_ITEMS = /^(?:filter|slice|concat|splice|toSorted|toReversed|toSpliced|with|flat)$/;
const TAKES_ITEMS = /^(?:push|unshift|fill|add|includes|indexOf|lastIndexOf|with)$/;
const GIVES_ITEM = /^(?:pop|shift|at|find|findLast|get)$/;
const GIVES_ITSELF = /^(?:sort|reverse|fill|copyWithin|add|set)$/;
const CALLS_WITH_ITEM =
	/^(?:map|flatMap|filter|find|findLast|findIndex|findLastIndex|some|every|forEach)$/;

/** The methods of lists, Maps and Sets that the pass follows. */
export const isListMethod = (name: string): boolean =>
	[CHANGES, SAME_ITEMS, TAKES_ITEMS, GIVES_ITEM, GIVES_ITSELF, CALLS_WITH_ITEM].some((r) =>
		r.test(name),
	) || /^(?:reduce|reduceRight|values|keys|entries|split|match|matchAll|join|then)$/.test(name);

/** A new array that a call makes. */
export function making(node: B.Node, item?: Cell): Cell {
	const made = new Cell();
	made.made.add(node);
	if (item) made.item.join(item);
	return made;
}

/** The pairs that `entries()` gives, which TypeScript's own code makes. */
export function pairs(of: Cell): Cell {
	const all = new Cell().keep();
	all.item.keep();
	all.item.item.join(of);
	return all;
}

/** Joins what a method of a list joins, and says what it gives. */
export function method(name: string, { node, on, args, spread }: MethodCall): Cell {
	if (CHANGES.test(name)) on.change();
	const from = name === 'splice' || name === 'toSpliced' ? 2 : name === 'with' ? 1 : 0;
	if (TAKES_ITEMS.test(name) || from === 2)
		args.slice(from).forEach((a, i) => on.item.join(spread[i + from] ? a.item : a));
	if (name === 'set' && args[1]) on.item.join(args[1]);
	const [first] = args;
	if (first && CALLS_WITH_ITEM.test(name)) {
		first.parameter(0).join(on.item);
		first.parameter(2).join(on);
	}
	if (first && /^(?:sort|toSorted)$/.test(name))
		for (const i of [0, 1]) first.parameter(i).join(on.item);
	if (GIVES_ITEM.test(name)) return on.item;
	if (GIVES_ITSELF.test(name)) return on;
	if (name === 'concat')
		// (An argument is an item or an array of them.)
		args.forEach((a) => on.item.join(a.item));
	if (name === 'flat') return making(node, on.item.item);
	if (SAME_ITEMS.test(name)) return making(node, on.item);
	switch (name) {
		case 'map':
			return making(node, first?.result);
		case 'flatMap':
			return making(node, first?.result.keep().item);
		case 'reduce':
		case 'reduceRight': {
			const total = args[1] ?? on.item;
			if (!first) return total;
			first.parameter(1).join(on.item);
			first.parameter(3).join(on);
			return total.join(first.parameter(0)).join(first.result);
		}
		case 'values':
			return withItem(on.item);
		case 'entries':
			return pairs(on.item);
		case 'keys':
			return new Cell().keep();
		case 'split':
		case 'match':
			return making(node, new Cell().mix());
		case 'matchAll':
			return new Cell().keep(true);
		case 'then':
			first?.parameter(0).join(on);
			return first ? first.result : on;
		case 'join':
			return new Cell().mix();
		default:
			return new Cell();
	}
}

/** Something to walk that TypeScript's own code makes, with items of the program. */
function withItem(item: Cell): Cell {
	const all = new Cell().keep();
	all.item.join(item);
	return all;
}
