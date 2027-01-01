// `break` and `continue` that leave a `try` with a `finally`: a number says which one it was, and the
// jump is made once the `finally` has run.
//
//       leaving = 1                     ' continue
//       GoTo Finally1
//       ...
//   Finally1:
//       ...
//       If leaving = 1 Then GoTo Continue1
import type * as B from '@babel/types';
import { isFunction, isNode } from '../desugar/rewrite';

type Jump = B.BreakStatement | B.ContinueStatement;

const isLoop = (n: B.Node): boolean => /^(?:For|While|DoWhile)\w*Statement$/.test(n.type);

/** Whether a `break` or a `continue` in a statement goes to something around it. */
export function jumpsOut(
	n: B.Node,
	inside = { loop: false, block: false },
	labels: readonly string[] = [],
): boolean {
	if (isFunction(n) || n.type === 'ClassBody') return false;
	if (n.type === 'BreakStatement' || n.type === 'ContinueStatement') {
		if (n.label) return !labels.includes(n.label.name);
		return n.type === 'BreakStatement' ? !inside.block : !inside.loop;
	}
	const here = isLoop(n)
		? { loop: true, block: true }
		: n.type === 'SwitchStatement'
			? { ...inside, block: true }
			: inside;
	const known = n.type === 'LabeledStatement' ? [...labels, n.label.name] : labels;
	return Object.values(n).some((v: unknown) =>
		(Array.isArray(v) ? v : [v]).some((c: unknown) => isNode(c) && jumpsOut(c, here, known)),
	);
}

/** The jumps out of one `try`, in the order they were written. */
export class PendingJumps {
	private readonly jumps: Jump[] = [];

	constructor(
		/** The variable that says which jump waits for the `finally`. */
		private readonly variable: string,
		private readonly target: string,
	) {}

	/** The lines in place of the jump. */
	leave(s: Jump): string[] {
		const isSame = (j: Jump): boolean => j.type === s.type && j.label?.name === s.label?.name;
		let at = this.jumps.findIndex(isSame);
		if (at < 0) at = this.jumps.push(s) - 1;
		return [`${this.variable} = ${at + 1}`, `GoTo ${this.target}`];
	}

	/** Makes the jumps, with the lines each takes outside the `try`. */
	*after(write: (s: Jump) => string[]): Generator<{ test: string; lines: string[] }> {
		for (const [i, s] of this.jumps.entries())
			yield { test: `If ${this.variable} = ${i + 1} Then`, lines: write(s) };
	}
}
