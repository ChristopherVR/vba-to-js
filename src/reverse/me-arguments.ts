// `Array(Me)` is error 438 in VBA: what goes into a ParamArray is taken for a value, and that of `Me`
// is its default member. (A variable that holds the same object is passed as the object.) A line
// that is written gets a call that gives the object back in those places: `Array(ObjectOf(Me))`.
import type * as B from '@babel/types';
import { visitAll } from './function-shape';
import { vbaIdentifier } from './own-names';

/** Where the ParamArray of a procedure begins, or null for one that has none. */
export type ManyFrom = (name: string) => number | null;

/** The functions of VBA itself that take any number of arguments. */
const OWN: Readonly<Record<string, number>> = { array: 0, callbyname: 3, choose: 1, switch: 0 };

const MAY_HAVE = /\bMe\s*(?:[,):]|$|'|Else\b)/;
const WORD = /[A-Za-z_]\w*/y;
const STARTS = new Set(['then', 'else', 'call']);

interface Frame {
	name: string | null;
	place: number;
	/** Where the argument begins. */
	from: number;
}

export function heldMe(line: string, many: ManyFrom, held: () => string): string {
	if (!MAY_HAVE.test(line)) return line;
	const places: number[] = [];
	let frame: Frame = { name: null, place: 0, from: 0 };
	const around: Frame[] = [];
	const close = (to: number): void => {
		const text = line.slice(frame.from, to);
		const name = frame.name?.toLowerCase();
		const first = text.trim() === 'Me' && name ? (OWN[name] ?? many(name)) : null;
		if (first !== null && frame.place >= first)
			places.push(frame.from + text.length - text.trimStart().length);
	};
	let word = '';
	let i = 0;
	for (; i < line.length; i++) {
		const c = line.charAt(i);
		if (c === "'") break;
		if (c === '"') {
			i = line.indexOf('"', i + 1);
			if (i < 0) return line;
			word = '';
			continue;
		}
		WORD.lastIndex = i;
		const [found] = WORD.exec(line) ?? [];
		if (found) {
			if (!around.length && STARTS.has(found.toLowerCase())) {
				close(i);
				frame = { name: null, place: 0, from: i + found.length };
				word = '';
			} else word = found;
			i += found.length - 1;
			continue;
		}
		if (c === '(') {
			around.push(frame);
			frame = { name: word, place: 0, from: i + 1 };
		} else if (c === ')') {
			close(i);
			frame = around.pop() ?? { name: null, place: 0, from: i + 1 };
		} else if (c === ',') {
			close(i);
			frame = { ...frame, place: frame.place + 1, from: i + 1 };
		} else if (c === ':' && !around.length) {
			close(i);
			frame = { name: null, place: 0, from: i + 1 };
		} else if (c === ' ' && word && !around.length && frame.name === null) {
			// (`ArrayPush xs, Me`: a call without parentheses.)
			frame = { name: word, place: 0, from: i + 1 };
		}
		word = '';
	}
	close(i);
	let out = line;
	for (const at of places.sort((a, b) => b - a))
		out = `${out.slice(0, at)}${held()}(Me)${out.slice(at + 2)}`;
	return out;
}

/** Where the rest parameter of each function of a file is, by its name in lower case. */
export function restPlaces(program: B.Program, into: Map<string, number>): void {
	visitAll([program], (n) => {
		const { key, id, init, value } = n as unknown as Record<
			'key' | 'id' | 'init' | 'value',
			B.Node | undefined
		>;
		const { params } = (init ?? value ?? n) as { params?: readonly B.Node[] };
		const name = key ?? id;
		if (!Array.isArray(params) || params.at(-1)?.type !== 'RestElement') return;
		if (name?.type !== 'Identifier') return;
		const own = vbaIdentifier(name.name).toLowerCase();
		into.set(own, Math.min(into.get(own) ?? Infinity, params.length - 1));
	});
}
