// What the functions of `Array`, `Object`, `Promise` and the like give of the arrays they are given.
import type * as B from '@babel/types';
import { Cell } from './cell';
import { making, pairs } from './methods';

/** What only reads what it is given, or calls it. */
export const READS =
	/^(?:console|Math|JSON|Number|String|Boolean|Symbol|BigInt|setTimeout|setInterval|setImmediate|queueMicrotask|clearTimeout|clearInterval|parseInt|parseFloat|isNaN|isFinite)$/;

/** Functions of `Array`, `Object` and the like. */
export function libraryCall(e: B.Node, name: string, args: readonly Cell[]): Cell {
	const [first = new Cell(), second] = args;
	switch (name) {
		case 'Array.from':
			second?.parameter(0).join(first.item);
			return making(e, second ? second.result : first.item);
		case 'Array.of': {
			const made = making(e);
			for (const a of args) made.item.join(a);
			return made;
		}
		case 'Object.keys':
			return making(e);
		case 'Object.values':
			first.root.isRecord = true;
			return making(e, first.item);
		case 'Object.entries':
			first.root.isRecord = true;
			return pairs(first.item);
		case 'Object.fromEntries': {
			const made = new Cell();
			made.isObject = true;
			made.item.join(first.item.item);
			return made;
		}
		case 'Object.assign':
			return args.reduce((a, b) => a.join(b), first);
		case 'Object.freeze':
		case 'Promise.resolve':
			return first;
		case 'Promise.all': {
			const all = new Cell().keep();
			all.item.join(first.item);
			return all;
		}
		case 'JSON.parse':
			return new Cell().keep(true);
		default:
			if (!READS.test(name.slice(0, name.indexOf('.'))) && name !== 'Array.isArray')
				for (const a of args) a.keep(true);
			return new Cell();
	}
}
