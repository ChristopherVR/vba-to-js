// `return list.sort()` gives the list that it sorts. What the program does with a shared list goes to
// the array in it, and the array is not the list: `(list.sort(), list)` is.
import type * as B from '@babel/types';
import { plain } from '../../array-changes';
import { nameOf } from '../name-index';
import { copyOf, find, rewrite } from '../rewrite';

const SAME = /^(?:sort|reverse|fill|copyWithin)$/;

/** The method calls one behind the other, and what the first is made on. */
interface Chain {
	readonly calls: readonly B.CallExpression[];
	readonly list: B.Expression;
}

const isSimple = (e: B.Node): boolean =>
	!find(e, (n): n is B.Node => /Call|New|Assign|Update|Function|Await|Yield/.test(n.type)).length;

function chainOf(e: B.Node, isShared: (on: B.Node) => boolean): Chain | null {
	const n = plain(e);
	if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression' || n.callee.computed)
		return null;
	if (!SAME.test(nameOf(n.callee.property) ?? '')) return null;
	const on = n.callee.object;
	const inner = chainOf(on, isShared);
	if (inner) return { calls: [...inner.calls, n], list: inner.list };
	return isSimple(on) && isShared(on) ? { calls: [n], list: on } : null;
}

/** Writes the calls whose value is asked for; `isShared` says whether an expression is such a list. */
export function listsThemselves(program: B.Program, isShared: (on: B.Node) => boolean): void {
	const done = new Set<B.Node>();
	rewrite(program, (n, parent) => {
		if (n.type !== 'CallExpression' || done.has(n)) return undefined;
		const chain = chainOf(n, isShared);
		if (!chain) return undefined;
		const { calls, list } = chain;
		for (const c of calls) done.add(c);
		if (calls.length === 1 && parent?.type === 'ExpressionStatement') return undefined;
		// (The first is made on the list as it is written, each other one on the list again.)
		for (const c of calls.slice(1)) (c.callee as B.MemberExpression).object = copyOf(list);
		const expressions = [...calls, copyOf(list)];
		return { type: 'SequenceExpression', expressions, loc: n.loc } as B.SequenceExpression;
	});
}
