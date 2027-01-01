// What TypeScript believes a variable or a field holds, as far as comparisons with constants tell:
// after `if (token.kind === Kind.Open)` it has `token.kind` as `Kind.Open`, also behind a call that
// gives it another value, and refuses to compare it with `Kind.Close` then. VBA has no such idea.
import type { Expr } from './ast';

/** One value: `true`, `12`, `"x"`, or `#Open`, the member of an Enum. */
export type Value = string;

/** The values a place can have (`only`; none when all are ruled out), or those it cannot have (`not`). */
export interface Belief {
	readonly only?: ReadonlySet<Value> | undefined;
	readonly not?: ReadonlySet<Value> | undefined;
	/** From an assignment, which says nothing of a place declared as a number or a text. */
	readonly given?: boolean;
}

/** What is believed of each place at one point of a function; null where nothing gets to. */
export type Beliefs = ReadonlyMap<string, Belief> | null;

export const NOTHING: Beliefs = new Map();

/** Values of a type that lists them all, a Boolean or an Enum: TypeScript keeps those it is given. */
const isListed = (v: Value): boolean => v.startsWith('#') || isTruth(v);

const isTruth = (v: Value): boolean => v === 'true' || v === 'false';

/** The name of a place that TypeScript follows: `x`, `this.x`, `token.kind`, `row[0]`. */
export function placeOf(e: Expr, isFixed: (name: string) => boolean = () => false): string | null {
	if (e.kind === 'id') return e.name;
	if (e.kind === 'postfix' && e.op === '!') return placeOf(e.operand, isFixed);
	if (e.kind !== 'member' && e.kind !== 'index') return null;
	const object = placeOf(e.object, isFixed);
	if (object === null) return null;
	if (e.kind === 'member') return `${object}.${e.name}`;
	const { index } = e;
	if (index.kind === 'lit') return `${object}[${index.text}]`;
	if (index.kind === 'str') return `${object}.${index.value}`;
	return index.kind === 'id' && isFixed(index.name) ? `${object}[${index.name}]` : null;
}

/** The value that a constant is; `text` is how it is written. */
export const valueOf = (e: Expr): Value | null => {
	if (e.kind === 'lit') return e.text;
	if (e.kind === 'str') return JSON.stringify(e.value);
	if (e.kind === 'unary' && e.operand.kind === 'lit') return e.op + e.operand.text;
	return e.kind === 'member' && e.constant ? `#${e.name}` : null;
};

const without = (all: ReadonlySet<Value>, gone: ReadonlySet<Value>): Set<Value> =>
	new Set([...all].filter((v) => !gone.has(v)));

/** The beliefs with one place changed. */
function put(beliefs: Beliefs, place: string, belief: Belief): Beliefs {
	if (!beliefs) return beliefs;
	const out = new Map(beliefs);
	if (belief.only || belief.not?.size) out.set(place, belief);
	else out.delete(place);
	return out;
}

/** The place has one of `values`: what the true side of `===` tells. */
export function believe(
	beliefs: Beliefs,
	place: string,
	values: ReadonlySet<Value>,
	isUnion: boolean,
): Beliefs {
	const now = beliefs?.get(place);
	if (!now || (now.given && !isUnion)) return put(beliefs, place, { only: values });
	if (now.not) return put(beliefs, place, { only: without(values, now.not) });
	return put(beliefs, place, { only: new Set([...values].filter((v) => now.only?.has(v))) });
}

/** The place does not have `value`: the false side. `isUnion` is an Enum or a Boolean. */
export function doubt(beliefs: Beliefs, place: string, value: Value, isUnion: boolean): Beliefs {
	const now = beliefs?.get(place);
	if (now?.only) return put(beliefs, place, { ...now, only: without(now.only, new Set([value])) });
	if (isTruth(value)) return put(beliefs, place, { only: new Set([String(value === 'false')]) });
	if (!isUnion) return beliefs;
	return put(beliefs, place, { not: new Set([...(now?.not ?? []), value]) });
}

/** Whether two sets of beliefs are the same. */
export function isSame(a: Beliefs, b: Beliefs): boolean {
	if (!a || !b) return a === b;
	const equal = (x?: ReadonlySet<Value>, y?: ReadonlySet<Value>): boolean =>
		x?.size === y?.size && [...(x ?? [])].every((v) => y?.has(v));
	return (
		a.size === b.size &&
		[...a].every(([place, x]) => {
			const y = b.get(place);
			return !!y && equal(x.only, y.only) && equal(x.not, y.not) && !!x.given === !!y.given;
		})
	);
}

/** The place, and each part of it, gets another value, of which `belief` holds. */
export function give(beliefs: Beliefs, place: string, belief: Belief | null = null): Beliefs {
	if (!beliefs) return beliefs;
	const isPart = (p: string): boolean =>
		p === place || (p.startsWith(place) && /^[.[]/.test(p.slice(place.length)));
	const out = new Map([...beliefs].filter(([p]) => !isPart(p)));
	if (belief) out.set(place, belief);
	return out;
}

/**
 * What is believed of a place that gets the value of another: all of it where the place has no
 * type of its own (`const was = kind`), else what only a Boolean or an Enum keeps.
 */
export function handedOn(belief: Belief | undefined, isTyped: boolean): Belief | null {
	if (!belief || (belief.given && ![...(belief.only ?? [])].every(isListed))) return null;
	if (!isTyped) return belief;
	return [...(belief.only ?? belief.not ?? [])].every(isListed) ? { ...belief, given: true } : null;
}

/**
 * Beliefs of a place of an Enum in terms of its members: `members` says which one a number or a
 * member of the same value is.
 */
export function spelled(
	beliefs: Beliefs,
	place: string,
	members: ReadonlyMap<Value, Value>,
): Beliefs {
	const now = beliefs?.get(place);
	if (!now) return beliefs;
	const named = (all: ReadonlySet<Value>): Set<Value> =>
		new Set([...all].map((v) => members.get(v) ?? v));
	if (now.only) return put(beliefs, place, { ...now, only: named(now.only) });
	return put(beliefs, place, {
		...now,
		not: undefined,
		only: without(new Set(members.values()), named(now.not ?? new Set())),
	});
}

/** What holds on both of two ways to a point. */
export function join(a: Beliefs, b: Beliefs): Beliefs {
	if (!a || !b) return a ?? b;
	const out = new Map<string, Belief>();
	for (const [place, x] of a) {
		const y = b.get(place);
		if (!y) continue;
		const given = !!(x.given || y.given);
		if (x.only && y.only) out.set(place, { only: new Set([...x.only, ...y.only]), given });
		else {
			const not =
				x.not && y.not
					? new Set([...x.not].filter((v) => y.not?.has(v)))
					: without((x.not ?? y.not)!, (x.only ?? y.only)!);
			if (not.size) out.set(place, { not, given });
		}
	}
	return out;
}

/** The values a place has, when they are known. */
export function valuesOf(
	beliefs: Beliefs,
	place: string,
	isUnion: boolean,
): ReadonlySet<Value> | null {
	const now = beliefs?.get(place);
	return now?.only?.size && (isUnion || !now.given) ? now.only : null;
}

/** Whether TypeScript has no value in common for a place and `values`. */
export function excludes(
	beliefs: Beliefs,
	place: string,
	values: ReadonlySet<Value>,
	isUnion: boolean,
): boolean {
	const now = beliefs?.get(place);
	if (!now || (now.given && !isUnion)) return false;
	if (now.only?.size === 0) return false;
	const all = [...values];
	if (now.not) return all.every((v) => now.not?.has(v));
	// (`if (text)` says nothing of which text it is.)
	if ([...(now.only ?? [])].every(isTruth) !== all.every(isTruth)) return false;
	return !all.some((v) => now.only?.has(v));
}
