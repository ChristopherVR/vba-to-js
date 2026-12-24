// The operators of a standalone module's debugger. The module does not say how an operand is
// declared, which can decide a result: `n + 1` overflows where `v + 1` becomes a Long. So each
// operator is worked out in every way the declarations allow, and answers only when they agree.
import { VbaRuntimeError, type Value } from 'vba-interpreter/runtime';
import { COMPARISON_TYPINGS } from '../../abi/comparison';
import type { Operators } from '../ops';
import { refuse } from './watch-syntax';

type Outcome = { readonly value: Value } | { readonly error: VbaRuntimeError };

function outcome(work: () => Value): Outcome {
	try {
		return { value: work() };
	} catch (error) {
		if (error instanceof VbaRuntimeError) return { error };
		throw error;
	}
}

const same = (a: Outcome, b: Outcome): boolean => {
	if ('error' in a || 'error' in b)
		return 'error' in a && 'error' in b && a.error.number === b.error.number;
	const [x, y] = [a.value, b.value] as { vt: number; v?: unknown; s?: unknown }[];
	return x!.vt === y!.vt && Object.is(x!.v, y!.v) && x!.s === y!.s;
};

/** What every one of `ways` gives. */
export function agreed(...ways: readonly (() => Value)[]): Value {
	const [first, ...rest] = ways.map(outcome) as [Outcome, ...Outcome[]];
	if (!rest.every((other) => same(first, other)))
		return refuse('this, whose result depends on how its variables are declared');
	if ('error' in first) throw first.error;
	return first.value;
}

const ARITHMETIC = {
	'+': 'add',
	'-': 'sub',
	'*': 'mul',
	'/': 'div',
	'\\': 'idiv',
	mod: 'mod',
	and: 'and',
	or: 'or',
	xor: 'xor',
	eqv: 'eqv',
	imp: 'imp',
} as const;
const RELATIONS = {
	'=': 'eq',
	'<>': 'ne',
	'<': 'lt',
	'<=': 'le',
	'>': 'gt',
	'>=': 'ge',
} as const;

const scalar = (v: Value): Value =>
	v.vt < 8192 && v.vt !== 9 && v.vt !== 36 ? v : refuse('an operator on an object or an array');

/** A Double that may have been rounded: VBA keeps more digits between two operations. */
const mayRound = (v: Value): boolean =>
	(v.vt === 4 || v.vt === 5 || v.vt === 7) && !Number.isSafeInteger(v.v as number);

export class PlainOperators {
	constructor(
		private readonly ops: Operators,
		private readonly compareText: boolean,
	) {}

	unary(operator: '-' | '+' | 'not', operand: Value): Value {
		const v = scalar(operand);
		if (operator === '+') return v;
		const name = operator === '-' ? 'neg' : 'not';
		return agreed(
			() => this.ops[name](v, true),
			() => this.ops[name](v, false),
		);
	}

	/** `worked`: an operand is itself the result of an operator. */
	binary(operator: string, left: Value, right: Value, worked: boolean): Value {
		const { ops } = this;
		if (operator === 'is') return ops.is(left, right);
		const a = scalar(left);
		const b = scalar(right);
		if (Object.hasOwn(RELATIONS, operator)) {
			if (worked && (mayRound(a) || mayRound(b))) return refuse('Double arithmetic this long');
			const relation = ops[RELATIONS[operator as keyof typeof RELATIONS]];
			const text = this.compareText ? 1 : 0;
			return agreed(...COMPARISON_TYPINGS.map((_, i) => () => relation(a, b, i * 2 + text)));
		}
		if (operator === '&') return ops.cat(a, b);
		if (operator === 'like') return ops.like(a, b, this.compareText);
		if (worked && (mayRound(a) || mayRound(b))) return refuse('Double arithmetic this long');
		if (operator === '^') return ops.pow(a, b);
		const work = ops[ARITHMETIC[operator as keyof typeof ARITHMETIC]];
		const ways = [() => work(a, b, true), () => work(a, b, false)];
		if (b.vt === 7 && (operator === '+' || operator === '-'))
			ways.push(() => ops.toDate(a, b, operator === '+' ? 1 : -1));
		return agreed(...ways);
	}
}
