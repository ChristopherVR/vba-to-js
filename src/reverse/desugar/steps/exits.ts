// The ways out of a loop body, other than its end.
import type * as B from '@babel/types';
import { block, id, isFunction, rewrite, run, call, member } from '../rewrite';
import { code } from './code';

export interface Exits {
	/** A `break` of the loop itself. */
	breaks: boolean;
	/** `return`, and the jumps to a label outside the loop. */
	readonly out: (B.ReturnStatement | B.BreakStatement | B.ContinueStatement)[];
}

export const isLoop = (n: B.Node): boolean =>
	/^(?:For|ForOf|ForIn|While|DoWhile)Statement$/.test(n.type);

/** The exits of a loop body; `label` is the loop's own. */
export function exitsOf(body: B.Statement, label: string | null): Exits {
	const out: Exits = { breaks: false, out: [] };
	const walk = (
		root: B.Node,
		inLoop: boolean,
		inSwitch: boolean,
		labels: readonly string[],
	): void =>
		rewrite(root, (n) => {
			if (isFunction(n) || n.type === 'ClassBody') return false;
			if (n.type === 'ReturnStatement') out.out.push(n);
			else if (n.type === 'BreakStatement' || n.type === 'ContinueStatement') {
				const target = n.label?.name ?? null;
				if (target === null) {
					if (n.type === 'BreakStatement' && !inLoop && !inSwitch) out.breaks = true;
				} else if (target === label) {
					if (n.type === 'BreakStatement') out.breaks = true;
				} else if (!labels.includes(target)) out.out.push(n);
			} else if (isLoop(n) || n.type === 'SwitchStatement' || n.type === 'LabeledStatement') {
				walk(
					n,
					inLoop || isLoop(n),
					inSwitch || n.type === 'SwitchStatement',
					n.type === 'LabeledStatement' ? [...labels, n.label.name] : labels,
				);
				return false;
			}
			return undefined;
		});
	walk({ type: 'File', body } as unknown as B.Node, false, false, []);
	return out;
}

/** Puts `steps.finish()` before each jump out of a loop. What a `return` gives is read first. */
export function finishBefore(
	body: B.Statement,
	{ out }: Exits,
	steps: string,
	finish: string,
	fresh: (base: string) => string,
): B.Statement {
	const root = block([body]);
	const close = (): B.Statement => run(call(member(id(steps), finish)));
	rewrite(root, (n) => {
		if (!out.includes(n as B.ReturnStatement)) return undefined;
		if (n.type !== 'ReturnStatement' || !n.argument)
			return block([close(), { ...n } as B.Statement]);
		const value = fresh('returned');
		return block(
			code('const $value = $argument; $close; return $value;', {
				...{ value, argument: n.argument },
				close: [close()],
			}),
		);
	});
	return root.body[0] as B.Statement;
}
