// The expressions of the narrowing pass (narrowing.ts): what each comparison tells of the places
// in it, and the type written where TypeScript would refuse one.
import { castTo, type Declared, type Expr } from './ast';
import {
	believe,
	doubt,
	excludes,
	give,
	handedOn,
	join,
	NOTHING,
	placeOf,
	spelled,
	valueOf,
	valuesOf,
	type Belief,
	type Beliefs,
	type Value,
} from './narrowed';

/** An expression as it is written, and what holds where it is true and where it is false. */
export interface Tested {
	readonly expr: Expr;
	readonly yes: Beliefs;
	readonly no: Beliefs;
}

type Binary = Extract<Expr, { kind: 'binary' }>;
type Arrow = Extract<Expr, { kind: 'arrow' }>;

/** The names and places that statements or expressions give another value. */
export function changedIn(node: unknown, into: Set<string> = new Set()): Set<string> {
	if (typeof node !== 'object' || node === null) return into;
	if (Array.isArray(node)) {
		for (const n of node) changedIn(n, into);
		return into;
	}
	const e = node as Expr;
	const target =
		e.kind === 'assign' ? e.target : e.kind === 'postfix' && e.op !== '!' ? e.operand : null;
	const place = target && placeOf(target);
	if (place) into.add(place);
	for (const v of Object.values(node)) if (typeof v === 'object') changedIn(v, into);
	return into;
}

export abstract class ExpressionNarrowing {
	protected now: Beliefs = NOTHING;
	/** What a handler of the `try` being followed may find. */
	protected caught: Beliefs = null;
	private readonly changed: ReadonlySet<string>;

	constructor(body: unknown) {
		this.changed = changedIn(body);
	}

	/** A function in an expression. */
	protected abstract arrow(e: Arrow): Expr;

	protected place(e: Expr): string | null {
		return placeOf(e, (name) => !this.changed.has(name));
	}

	/** A place gets a value. */
	protected gives(place: string, belief: Belief | null): void {
		this.now = give(this.now, place, belief);
		this.caught = join(this.caught, this.now);
	}

	/** Says what is believed of a place of an Enum by the names of its members. */
	protected spell(place: string, { members }: Declared): void {
		if (members) this.now = spelled(this.now, place, members);
	}

	/** What is believed of a place that gets the value of `e`. */
	protected belief(e: Expr, isTyped: boolean): Belief | null {
		const value = valueOf(e);
		if (value !== null) return { only: new Set([value]), given: isTyped };
		const place = this.place(e);
		return place === null ? null : handedOn(this.now?.get(place), isTyped);
	}

	/** An expression whose truth decides what runs next. */
	protected test(e: Expr): Tested {
		if (e.kind === 'unary' && e.op === '!') {
			const { expr, yes, no } = this.test(e.operand);
			return { expr: { ...e, operand: expr }, yes: no, no: yes };
		}
		if (e.kind === 'binary' && (e.op === '&&' || e.op === '||')) {
			const left = this.test(e.left);
			const isAnd = e.op === '&&';
			this.now = isAnd ? left.yes : left.no;
			const right = this.test(e.right);
			return {
				expr: { ...e, left: left.expr, right: right.expr },
				yes: isAnd ? right.yes : join(left.yes, right.yes),
				no: isAnd ? join(left.no, right.no) : right.no,
			};
		}
		if (e.kind === 'binary' && e.declared) return this.comparison(e, e.declared());
		const expr = this.expr(e);
		if (e.kind === 'lit' && /^(?:true|false)$/.test(e.text))
			return e.text === 'true'
				? { expr, yes: this.now, no: null }
				: { expr, yes: null, no: this.now };
		const place = this.place(e);
		if (place === null) return { expr, yes: this.now, no: this.now };
		return {
			expr,
			yes: believe(this.now, place, new Set(['true']), true),
			no: doubt(this.now, place, 'true', true),
		};
	}

	/** `place === constant`, and `place === place`. */
	private comparison(e: Binary, declared: Declared): Tested {
		const { type, members, isListed: union } = declared;
		const [left, right] = [this.expr(e.left), this.expr(e.right)];
		const sides = [e.left, e.right].map((side, i) => {
			if (e.constant === (i ? 'right' : 'left')) {
				const value = valueOf(side) ?? this.place(side);
				const values = value === null ? null : new Set<Value>([members?.get(value) ?? value]);
				return { place: null, values };
			}
			const place = this.place(side);
			if (place !== null) this.spell(place, declared);
			return { place, values: place === null ? null : valuesOf(this.now, place, union) };
		});
		const [a, b] = sides as [(typeof sides)[0], (typeof sides)[0]];
		const refuses = (x: typeof a, y: typeof a): boolean =>
			x.place !== null && !!y.values && excludes(this.now, x.place, y.values, union);
		if (refuses(a, b)) return this.same({ ...e, left: castTo(left, type), right });
		if (refuses(b, a)) return this.same({ ...e, left, right: castTo(right, type) });
		let [yes, no] = [this.now, this.now];
		for (const [x, y] of [
			[a, b],
			[b, a],
		] as const) {
			if (x.place === null || !y.values) continue;
			yes = believe(yes, x.place, y.values, union);
			const [only] = y.values;
			if (y.values.size === 1) no = doubt(no, x.place, only as string, union);
		}
		const expr = { ...e, left, right };
		return e.op === '===' ? { expr, yes, no } : { expr, yes: no, no: yes };
	}

	private same(expr: Expr): Tested {
		return { expr, yes: this.now, no: this.now };
	}

	protected expr(e: Expr): Expr {
		switch (e.kind) {
			case 'binary': {
				if (e.declared || e.op === '&&' || e.op === '||') {
					const { expr, yes, no } = this.test(e);
					this.now = join(yes, no);
					return expr;
				}
				const left = this.expr(e.left);
				return { ...e, left, right: this.expr(e.right) };
			}
			case 'cond': {
				const { expr: test, yes, no } = this.test(e.test);
				this.now = yes;
				const then = this.expr(e.then);
				const after = this.now;
				this.now = no;
				const other = this.expr(e.else);
				this.now = join(after, this.now);
				return { ...e, test, then, else: other };
			}
			case 'assign': {
				const target = this.expr(e.target);
				const value = this.expr(e.value);
				const place = this.place(e.target);
				if (place !== null) this.gives(place, e.op === '=' ? this.belief(e.value, true) : null);
				return { ...e, target, value };
			}
			case 'postfix': {
				const place = e.op === '!' ? null : this.place(e.operand);
				const operand = this.expr(e.operand);
				if (place !== null) this.gives(place, null);
				return { ...e, operand };
			}
			case 'spread':
			case 'await':
			case 'unary':
			case 'as':
				return { ...e, operand: this.expr(e.operand) };
			case 'call':
			case 'new': {
				const callee = this.expr(e.callee);
				return { ...e, callee, args: e.args.map((a) => this.expr(a)) };
			}
			case 'member':
				return { ...e, object: this.expr(e.object) };
			case 'index': {
				const object = this.expr(e.object);
				return { ...e, object, index: this.expr(e.index) };
			}
			case 'array':
				return { ...e, items: e.items.map((i) => this.expr(i)) };
			case 'object':
				return { ...e, entries: e.entries.map((n) => ({ ...n, value: this.expr(n.value) })) };
			case 'template':
				return { ...e, parts: e.parts.map((p) => (typeof p === 'string' ? p : this.expr(p))) };
			case 'arrow':
				return this.arrow(e);
			default:
				return e;
		}
	}
}
