// `x.map((v) => v + 1)` where a class of the program has a `map` of its own, and `x` is one of its
// objects or nothing tells what it is: the class takes the function as a value, so it is not written in place of the call.
import type * as B from '@babel/types';
import { find, isFunction } from './desugar/rewrite';
import type { ProgramInfo } from './program-info';
import { CALLBACK_METHODS, markValued } from './substitutes/inline-callbacks';

const lower = (name: string): string => name.toLowerCase();

export function ownCallbacks(program: ProgramInfo, programs: readonly B.Program[]): void {
	const own = new Set<string>();
	for (const { members } of program.classes.values())
		for (const m of members.values())
			if (m.kind === 'method' && CALLBACK_METHODS.has(m.name)) own.add(m.name);
	if (!own.size) return;
	const isCall = (n: B.Node): n is B.CallExpression => n.type === 'CallExpression';
	for (const p of programs)
		for (const n of find(p, isCall)) {
			const c = n.callee;
			if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier') continue;
			if (!own.has(c.property.name) || !n.arguments.some(isFunction)) continue;
			const t = program.statics.of(c.object);
			const has =
				!!t && !!program.classes.get(t.name.toLowerCase())?.members.has(lower(c.property.name));
			if (!t || has || (t.name === 'Variant' && !t.list && !t.array && !t.dict)) markValued(n);
		}
}
