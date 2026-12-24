// Object lifetimes for Class_Terminate ([MS-VBAL] 5.2.4.3.2), on the runtime's reference counting
// (`retain`, `release`, `escape`, `TerminationQueue`). Generated code counts the references its
// variables hold (`sw` on every store of something that can be an object), releases a procedure's
// locals in reverse order when it leaves, and collects at the end of each statement the objects
// whose count reached zero: their Class_Terminate runs then, with errors in it dropped and Err left
// as the interrupted code had it. All of it is generated only when some class has a Terminate, and
// only into procedures that can touch an object, so other code pays nothing.
//
// An array or a record is owned by the variables that hold it and holds what is in it meanwhile
// (vba-interpreter's `Holder`), so every operation here takes any value. The value a store retains is
// the variable's own copy: lowering copies before it stores.
//
// The temporary objects a call is given are held by the activation that takes them (`hold`), so an
// error that leaves it releases them before the caller's handler runs. What a statement borrows
// while it is evaluated is in `pins.ts`.
import { isTrappable } from 'vba-interpreter/exec';
import {
	assignRecord,
	collectTerminations,
	EMPTY,
	isHeld,
	NOTHING,
	release,
	retain,
	VbaArray,
	VbaRuntimeError,
	ForEachCursor,
	type ErrObject,
	type MaybePromise,
	type Ref,
	type TerminationQueue,
	type Udt,
	type Value,
} from 'vba-interpreter/runtime';
import { EventSlot } from './events';
import { ConvertedRef, HeldCell } from './held-cell';
import { isRef } from './late-arg';
import type { RunSlot } from './guard';
import { ParamArray } from './param-array';
import { isP } from './promise';
import { StoreOrder } from './store-order';

/** An object whose Class_Terminate may be due: it checks its count again before running it. */
export interface Terminable {
	/** `left` puts the call depth back when an error left Class_Terminate. */
	terminate(left: () => void): MaybePromise<void>;
}

/** A store into a Variant: the array a For Each walks stays in it until the loop ends. */
export const hs = (next: Value, old: Value): Value => {
	if (old.vt === 8192 && old.v.held > 0) throw new VbaRuntimeError(10);
	return next;
};

/** The same for a field of a record. */
export const hf = (record: Udt, field: string, next: Value): void =>
	record.set(field, hs(next, record.get(field)));

export class Lifetimes {
	constructor(
		/** Objects are counted and queued (see `ProgramAnalysis` for when). */
		readonly on: boolean,
		private readonly slot: RunSlot,
		private readonly err: ErrObject,
	) {}

	private failing = false;
	/** The order of what a property store was given. */
	readonly stores = new StoreOrder(
		() => this.slot.q,
		() => this.slot.g.depth,
	);

	/** An object of the project is about to be made: one too many for the run is error 7. */
	making(): void {
		const { g, maxObjects } = this.slot;
		if (++g.objects > maxObjects) {
			g.objects--;
			throw new VbaRuntimeError(7);
		}
	}

	unmade(): void {
		this.slot.g.objects--;
	}

	/** An object whose last counted reference went (or a new one nobody holds yet). */
	queue(o: Terminable): void {
		if (this.on) this.slot.q.push(o, this.slot.g.depth);
	}

	/** The place in line of the next object. */
	get mark(): number {
		return this.on ? this.slot.q.mark : 0;
	}

	/** The object of a call ends before the other temporaries of its statement. */
	readonly first = (v: Value): Value => {
		if (this.on) this.slot.q.rank(v, 0);
		return v;
	};

	/** What the end of a call takes from a variable ends before the temporaries of the statement. */
	readonly replaced = (v: Value): void => {
		if (this.on) this.slot.q.rank(v, 0.5);
	};

	/**
	 * The object `v` of a call, evaluated since `mark`, after the arguments, though it stands before
	 * them: they end with it, but `stored`, the value of a property, after the others.
	 */
	receiver(v: Value, args: readonly unknown[], mark: number, stored?: unknown): Value {
		const { q } = this.slot;
		if (!this.on || q.size === 0) return v;
		// What is in an array made for them ends as they do.
		const made = args.flatMap((a) => {
			const v = temporary(a);
			return v?.vt === 8192 ? v.v.data : (v ?? []);
		});
		q.rank(v, 0);
		if (stored === undefined) for (const a of made) q.rank(a, 0);
		else q.rank(temporary(stored) ?? EMPTY, 2);
		q.precede(mark, made);
		return v;
	}

	/** A counted store: retains what is stored, then releases what it replaces. */
	readonly sw = (next: Value, old: Value): Value => {
		if (old.vt === 8192) hs(next, old);
		if (isHeld(next)) retain(next);
		if (isHeld(old)) release(old);
		return next;
	};

	/** A With block's subject: held until the block ends (or the procedure, after Exit or GoTo). */
	readonly ws = (next: Value, old: Value | null | undefined): Value => {
		retain(next);
		if (old) release(old);
		return next;
	};

	/** `Me`, held for its activation, and a record made for a variable. */
	readonly hd = (v: Value): Value => {
		retain(v);
		return v;
	};

	/** A cell for an expression passed ByRef to a parameter that can hold an object. */
	readonly tmpO = (v: Value): Ref => new HeldCell(v);

	/**
	 * What an activation holds of its arguments: its own copy of each value and, until it is over,
	 * the objects its caller passed, whatever the parameters are set to. For the ByVal ones that are
	 * `variants` (bits) the caller keeps only an object that nothing else holds, and for a ByRef one
	 * an object made for a late-bound call. In plain
	 * Basic (-1) it keeps them all.
	 */
	readonly hold = (variants: number, ...params: (Value | Ref | undefined)[]): Held | null => {
		const { pins } = this.slot;
		const basic = variants < 0;
		const late = basic || pins.late;
		const variant = (i: number): boolean => !basic && i < 31 && ((variants >> i) & 1) === 1;
		pins.late = false;
		let held: Held | null = null;
		let shared: Set<unknown> | null = null;
		const made: Value[] | null = basic ? null : [];
		for (const [i, p] of params.entries()) {
			if (p === undefined) continue;
			if (!isRef(p)) {
				if (!isHeld(p)) continue;
				const lent = !variant(i) || !isShared(p);
				retain(p);
				if (lent && p.vt === 9) (held ??= new Held()).keep(p);
				if (made) this.taken(p, variant(i) && !late, made);
				if (!lent && p.vt === 9) (shared ??= new Set()).add(p.v);
				if (p.vt === 8192 && p.v instanceof ParamArray) {
					if (late) for (const v of p.v.temporaries) (held ??= new Held()).keep(v);
					for (const ref of p.v.variables)
						if (ref instanceof HeldCell && ref.adopt()) (held ??= new Held()).linked.push(ref);
				}
			} else if (p instanceof HeldCell && p.adopt()) {
				(held ??= new Held()).cells.push(p);
				const own = p.get();
				if (late && !(p instanceof ConvertedRef)) held.keep(own);
				if (made) this.taken(own, variant(i) && !late, made);
			}
		}
		if (made?.length) this.slot.q.follow(made);
		if (held && made)
			held.made = shared ? made.filter((x) => x.vt === 9 && !shared?.has(x.v)) : made;
		return held;
	};

	/**
	 * An object made for a parameter ends with the statement: in the order the calls start, those an
	 * early-bound call gives to Variants after the others.
	 */
	private taken(v: Value, variant: boolean, made: Value[]): void {
		for (const x of v.vt === 8192 ? v.v.data : [v]) {
			made.push(x);
			if (variant) this.slot.q.rank(x, 1.5);
		}
	}

	/** Releases a parameter: a copy, or what a reference's temporary holds when it is this activation's. */
	readonly rlArg = (held: Held | null, p: unknown, lent = false): void => {
		const own =
			p instanceof HeldCell ? (held?.cells.includes(p) ? p.get() : null) : isValue(p) ? p : null;
		if (!own) return;
		if (lent && own.vt !== 8192) this.rlUp(own);
		else this.releaseGiven(own);
	};

	/** What goes with the caller's statement: the result, the object a method runs on. */
	readonly rlUp = (v: Parameters<Lifetimes['rl']>[0], held?: Held | null): void => {
		this.atCaller(() => void this.rl(v));
		if (!held?.lent || this.slot.q.size === 0) return;
		// A result nobody takes ends after what the call was given.
		const own = v instanceof HeldCell ? v.get() : isValue(v) ? v : null;
		if (own?.vt === 9) this.slot.q.follow([own]);
	};

	private releaseGiven(v: Value): void {
		// An array made for the call goes with the caller's statement, as the objects it lent do.
		if (v.vt === 8192) this.atCaller(() => this.releaseArray(v));
		else release(v);
	}

	/** What a ParamArray holds goes in the order of its elements. */
	private releaseArray(v: Extract<Value, { vt: 8192 }>): void {
		const made = v.v instanceof ParamArray ? v.v.temporaries : [];
		release(v);
		this.slot.q.follow(made);
		// Whatever the procedure called them for.
		for (const x of made) this.slot.q.rank(x, 1);
	}

	/** What the caller lent goes with the caller's statement. */
	private atCaller(work: () => void): void {
		const { g } = this.slot;
		g.depth--;
		work();
		g.depth++;
	}

	/** Releases a variable that goes away: its object, array or record, a loop's cursor. */
	readonly rl = (
		v: Value | VbaArray | HeldCell | Held | ForEachCursor | null | undefined,
	): null => {
		if (!v) return null;
		if (v instanceof ForEachCursor) v.close();
		else if (v instanceof HeldCell) release(v.get());
		else if (v instanceof Held) {
			this.atCaller(() => v.release(this.slot.q));
		} else if (v instanceof VbaArray) v.release();
		else release(v);
		return null;
	};

	/**
	 * Runs Class_Terminate of the objects due at the end of a statement of a frame at `depth` that
	 * began at queue position `since`: the runtime's shared loop, so errors in a Terminate are dropped
	 * with Err restored, while Stop, End and aborts still end the run.
	 */
	readonly gc = (depth: number, since: number): MaybePromise<void> => {
		const { q } = this.slot;
		// What a failed statement drops terminates before its error reaches Err.
		const restore = this.failing ? this.err.save() : null;
		this.failing = false;
		const r = collectTerminations(q, depth, since, this.err, this.terminate, escapesTerminate);
		return isP(r) ? r.then(() => restore?.()) : restore?.();
	};

	/** An error was trapped: what its statement dropped is still to terminate. */
	trapped(): void {
		if (this.slot.q.size > 0) this.stores.failed();
		this.failing = this.slot.q.size > 0;
	}

	/**
	 * Runs one Class_Terminate. An error that leaves it is dropped, so the level the interrupted
	 * code runs at, and its line, are put back here.
	 */
	private readonly terminate = (o: Terminable): MaybePromise<void> => {
		const { slot } = this;
		const { g, ln } = slot;
		const { depth } = g;
		const left = (): void => {
			g.depth = depth;
			slot.ln = ln;
		};
		const failed = (e: unknown): never => {
			left();
			throw e;
		};
		try {
			const r = o.terminate(left);
			return isP(r) ? r.catch(failed) : r;
		} catch (e) {
			return failed(e);
		}
	};

	/**
	 * Ends the test of a statement's header: gives back what it borrowed since `pins`, and in a
	 * procedure that counts objects collects as `gc` does, before the body runs.
	 */
	readonly hdr = <T>(value: T, pins: number, depth?: number, since = 0): MaybePromise<T> => {
		this.slot.pins.unpin(pins);
		if (depth === undefined || this.slot.q.size === 0) return value;
		const r = this.gc(depth, since);
		return isP(r) ? r.then(() => value) : value;
	};

	/**
	 * On an error leaving a procedure: its locals terminate before a caller's handler runs. The
	 * activation is over then, so what the terminated objects held in turn goes with the caller's
	 * statement.
	 */
	readonly gcErr = (e: unknown, depth: number, since: number): MaybePromise<void> => {
		if (!isTrappable(e) || this.slot.q.size === 0) return undefined;
		this.stores.failed(depth);
		this.slot.g.depth = depth - 1;
		return this.gc(depth, since);
	};

	/** Everything still queued when a run ends (synchronous unless a Class_Terminate waits). */
	drain(rounds = 0): MaybePromise<void> {
		for (; this.slot.q.size > 0 && rounds <= 1_000_000; rounds++) {
			const r = this.gc(0, 0);
			if (isP(r)) return this.slot.park(r).then(() => this.drain(rounds + 1));
		}
		return undefined;
	}
}

/** The value an argument list made itself. */
const temporary = (a: unknown): Value | null =>
	a instanceof HeldCell ? a.get() : isValue(a) ? a : null;

/** What leaves Class_Terminate instead of being dropped: Stop, End and aborts. */
const escapesTerminate = (e: unknown): boolean => !isTrappable(e);

/** The temporaries an activation holds for its caller. */
class Held {
	readonly cells: HeldCell[] = [];
	/** The cells of variables a ParamArray stands for. */
	readonly linked: HeldCell[] = [];
	private readonly values: Value[] = [];
	/** What the call was given, in the order it ends. */
	made: readonly Value[] | null = null;
	/** Whether the caller made an object for the call. */
	get lent(): boolean {
		return this.values.length > 0;
	}
	keep(v: Value): void {
		if (v.vt !== 9) return;
		retain(v);
		this.values.push(v);
	}
	release(q: TerminationQueue<Terminable>): void {
		for (const v of this.values) release(v);
		q.follow(this.made ?? this.values);
		for (const cell of this.linked) release(cell.get());
	}
}

/**
 * Empties the variables of an instance (after its Class_Terminate): what they hold goes, and an
 * event raised later finds no handler of it. A procedure of the instance may still be running, or
 * reach it later: what it stores then is counted, so each variable keeps or renews its storage.
 * `variants` are the fields that start Empty.
 */
export function releaseFields(
	fields: Record<string, unknown>,
	variants: ReadonlySet<string>,
): void {
	for (const key of Object.keys(fields)) {
		const x = fields[key];
		if (x instanceof VbaArray) {
			if (x.elemVt === 9 || x.elemVt === 12 || x.elemVt === 36) x.reset();
		} else if (x instanceof EventSlot) x.unbind();
		else if (isValue(x) && (isHeld(x) || variants.has(key))) {
			if (variants.has(key)) fields[key] = EMPTY;
			else if (x.vt === 9) fields[key] = NOTHING;
			else if (x.vt === 36) {
				if (x.v.type.holds) assignRecord(x.v, x.v.type.create());
				continue;
			}
			release(x);
		}
	}
}

/** The fields of a new instance that are Variants. */
export function variantFields(fields: Readonly<Record<string, unknown>>): ReadonlySet<string> {
	return new Set(Object.keys(fields).filter((key) => fields[key] === EMPTY));
}

/** Whether a variable, or anything else that counts, holds the object `v`. */
const isShared = (v: Value): boolean =>
	v.vt === 9 && (v.v as { shared?: boolean } | null)?.shared === true;

const isValue = (x: unknown): x is Value => typeof x === 'object' && x !== null && 'vt' in x;
