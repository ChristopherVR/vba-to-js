// The states of a generator: each block runs to its end without stopping, and says what comes
// next. `render` writes them as the cases of a `switch` over the state, a block that only one
// other leads to inside that one, so a simple generator has a state for its loop and one for
// each `yield`.
import type * as B from '@babel/types';
import { block, member, run, self, store } from '../rewrite';
import { code, numeral, statement } from './code';

export type End =
	| { readonly is: 'goto'; readonly to: Block }
	| { readonly is: 'if'; readonly test: B.Expression; readonly yes: Block; readonly no: Block }
	| { readonly is: 'yield'; readonly value: B.Expression; readonly then: Block }
	| { readonly is: 'done'; readonly value: B.Expression | null }
	| { readonly is: 'throw'; readonly value: B.Expression }
	/** To the state a field holds: what comes after a `finally`. */
	| { readonly is: 'field'; readonly field: string };

export class Block {
	readonly body: B.Statement[] = [];
	end: End | null = null;
	/** Reached through a number held at run time, not from another block. */
	entry = false;
	state = -1;

	constructor(
		/** Where an error in it goes: a block, or null for the caller. */
		readonly handler: Block | null,
	) {}
}

/** The names of the fields the states use. */
export interface StateFields {
	readonly state: string;
	readonly handler: string;
	readonly current: string;
	readonly sent: string;
}

export interface Rendering {
	readonly blocks: readonly Block[];
	readonly start: Block;
	readonly fields: StateFields;
	/** The name of the local that holds the state while it runs. */
	readonly at: string;
	/** Whether the value of `return` is kept for the caller. */
	readonly result: boolean;
	readonly guarded: boolean;
	readonly clearsSent: boolean;
}

export const DONE = -1;

const nextOf = (end: End | null): Block[] => {
	if (end?.is === 'goto') return [end.to];
	if (end?.is === 'if') return [end.yes, end.no];
	return end?.is === 'yield' ? [end.then] : [];
};

const leaves = (list: readonly B.Statement[]): boolean => {
	const last = list.at(-1);
	if (last?.type === 'IfStatement')
		return (
			!!last.alternate &&
			leaves((last.consequent as B.BlockStatement).body) &&
			leaves((last.alternate as B.BlockStatement).body)
		);
	return last?.type === 'ReturnStatement' || last?.type === 'ThrowStatement';
};

export class States {
	/** Numbers of blocks inside statements, given once the states are counted. */
	private readonly numbers: { node: B.NumericLiteral; of: Block | null }[] = [];

	/** The state of a block, as a number in the code. */
	numberOf(of: Block | null): B.Expression {
		const node = numeral(0) as B.NumericLiteral;
		if (of) of.entry = true;
		this.numbers.push({ node, of });
		return node;
	}

	render(r: Rendering): { cases: B.Statement; loops: boolean } {
		const { fields } = r;
		// A block that does nothing is the one it leads to.
		const real = (b: Block): Block => {
			let at = b;
			for (let i = 0; i < 1000 && !at.entry && !at.body.length && at.end?.is === 'goto'; i++) {
				if (at.end.to.handler !== at.handler) break;
				at = at.end.to;
			}
			return at;
		};
		for (const b of r.blocks) {
			const { end } = b;
			if (end?.is === 'goto') b.end = { ...end, to: real(end.to) };
			else if (end?.is === 'if') b.end = { ...end, yes: real(end.yes), no: real(end.no) };
			else if (end?.is === 'yield') b.end = { ...end, then: real(end.then) };
		}
		const start = real(r.start);
		const seen = new Set<Block>();
		const led = new Map<Block, number>();
		const resumed = new Set<Block>();
		const visit = (from: Block): void => {
			const stack = [from];
			for (let b = stack.pop(); b; b = stack.pop()) {
				if (seen.has(b)) continue;
				seen.add(b);
				if (b.end?.is === 'yield') resumed.add(b.end.then);
				for (const next of nextOf(b.end)) {
					led.set(next, (led.get(next) ?? 0) + 1);
					stack.push(next);
				}
			}
		};
		visit(start);
		for (const b of r.blocks) if (b.entry) visit(b);
		const own = [
			start,
			...r.blocks.filter(
				(b) => b !== start && seen.has(b) && (b.entry || resumed.has(b) || (led.get(b) ?? 0) > 1),
			),
		];
		own.forEach((b, i) => (b.state = i));
		for (const { node, of } of this.numbers) node.value = of ? of.state : 0;

		let loops = false;
		const inside = new Set(own);
		const set = (name: string, value: B.Expression): B.Statement =>
			run(store(member(self(), name), value));
		const handlerNumber = (b: Block): B.Expression => numeral(b.handler ? b.handler.state : 0);
		const go = (to: Block, from: Block): B.Statement[] => {
			const moved =
				r.guarded && !to.entry && to.handler !== from.handler
					? [set(fields.handler, handlerNumber(to))]
					: [];
			if (!inside.has(to)) return [...moved, ...write(to)];
			loops = true;
			return [...moved, statement('$at = $state;', { at: r.at, state: to.state })];
		};
		const write = (b: Block): B.Statement[] => {
			const out = [...b.body];
			if (b.entry && r.guarded) out.unshift(set(fields.handler, handlerNumber(b)));
			const { end } = b;
			switch (end?.is) {
				case 'goto':
					out.push(...go(end.to, b));
					break;
				case 'if': {
					const yes = go(end.yes, b);
					const no = go(end.no, b);
					const test = { type: 'IfStatement', test: end.test, consequent: block(yes) };
					if (leaves(yes)) out.push({ ...test, alternate: null } as B.IfStatement, ...no);
					else out.push({ ...test, alternate: no.length ? block(no) : null } as B.IfStatement);
					break;
				}
				case 'yield':
					out.push(
						set(fields.current, end.value),
						...(r.clearsSent ? code('this.$sent = undefined;', { sent: fields.sent }) : []),
						...(r.guarded && end.then.handler !== b.handler && !end.then.entry
							? [set(fields.handler, handlerNumber(end.then))]
							: []),
						set(fields.state, numeral(end.then.state)),
						...code('return true;'),
					);
					break;
				case 'throw':
					out.push({ type: 'ThrowStatement', argument: end.value } as B.ThrowStatement);
					break;
				case 'field':
					loops = true;
					out.push(statement('$at = this.$field;', { at: r.at, field: end.field }));
					break;
				default:
					if (r.result)
						out.push(
							set(
								fields.current,
								end?.value ?? ({ type: 'Identifier', name: 'undefined' } as B.Identifier),
							),
						);
					out.push(...code('return false;'));
			}
			return out;
		};
		const cases = own.map((b) => {
			const consequent = write(b);
			if (!leaves(consequent)) consequent.push(...(breaks() as B.Statement[]));
			return { type: 'SwitchCase', test: numeral(b.state), consequent } as B.SwitchCase;
		});
		cases.push({
			type: 'SwitchCase',
			test: null,
			consequent: r.result
				? code('this.$current = undefined; return false;', { current: fields.current })
				: code('return false;'),
		} as unknown as B.SwitchCase);
		return {
			cases: {
				type: 'SwitchStatement',
				discriminant: { type: 'Identifier', name: r.at },
				cases,
			} as unknown as B.SwitchStatement,
			loops,
		};
	}
}

const breaks = (): B.Statement[] => [{ type: 'BreakStatement', label: null } as B.BreakStatement];
