// VBA locks an array while `For Each` walks it, and releases it when the loop ends, at `Exit For`
// and when the procedure is left. A loop left in another way (`continue outer`, which is a `GoTo`,
// or an error a `catch` of the same procedure takes) leaves its array locked: running the loop
// again, or storing to the array, is error 10. The lock also stops a loop that changes the array
// it walks. Loops that would meet the lock walk the array by its index instead.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { visitOwn } from '../function-shape';

/** How a loop has to walk its array. */
export type Walking =
	/** `For Each`: it ends as VBA expects. */
	| 'each'
	/** By the index of a copy: it can be left with the array locked, or stores another array. */
	| 'copy'
	/** By the index of the variable, whose length changes in the loop. */
	| 'live';

const RESIZING = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'reverse', 'sort', 'fill']);

const LOOPS = new Set([
	'ForStatement',
	'ForInStatement',
	'ForOfStatement',
	'WhileStatement',
	'DoWhileStatement',
]);

export function walkingOf(
	x: ExpressionWriter,
	s: B.ForOfStatement | B.ForInStatement,
	label: string | null,
): Walking {
	if (!x.ctx.handwritten) return 'each';
	const over = s.type === 'ForOfStatement' && s.right.type === 'Identifier' ? s.right.name : null;
	const change = over === null ? null : changes(s.body, over);
	if (change) return change;
	const { proc } = x;
	// An error leaves the loop for a handler of this procedure; without a loop around, only an
	// array that is a variable is met again.
	const caught =
		proc.traps.length > 0 &&
		(proc.loops.length > 0 || s.right.type === 'Identifier' || s.right.type === 'MemberExpression');
	return caught || jumpsOut(s.body, label, proc.exits.length > 0) ? 'copy' : 'each';
}

/** Whether a jump in the body leaves the loop by a `GoTo`, or by leaving a loop around it. */
function jumpsOut(body: B.Statement, own: string | null, returnsJump: boolean): boolean {
	const inside = new Set<string>();
	let nested = false;
	visitOwn(body, (n) => {
		if (n.type === 'LabeledStatement') inside.add(n.label.name);
		if (LOOPS.has(n.type)) nested = true;
	});
	let out = false;
	visitOwn(body, (n) => {
		if (n.type === 'ReturnStatement' && returnsJump) out = true;
		if (n.type !== 'BreakStatement' && n.type !== 'ContinueStatement') return;
		const to = n.label?.name;
		if (!to || inside.has(to)) return;
		// `continue own` stays in the loop; `break own` is `Exit For` unless a loop is between.
		if (to !== own || (n.type === 'BreakStatement' && nested)) out = true;
	});
	return out;
}

/** What the body does to the array variable the loop walks. */
function changes(body: B.Statement, name: string): Walking | null {
	const is = (n: B.Node | null | undefined): boolean => n?.type === 'Identifier' && n.name === name;
	let found: Walking | null = null;
	visitOwn(body, (n) => {
		if (n.type === 'AssignmentExpression') {
			if (is(n.left)) found = 'copy';
			else if (n.left.type === 'MemberExpression' && is(n.left.object)) found ??= 'live';
		} else if (n.type === 'UpdateExpression') {
			if (n.argument.type === 'MemberExpression' && is(n.argument.object)) found ??= 'live';
		} else if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression') {
			const { object, property } = n.callee;
			if (is(object) && property.type === 'Identifier' && RESIZING.has(property.name))
				found ??= 'live';
		}
	});
	return found;
}
