// Loop bounds and selectors belong to the procedure invocation. A transfer to
// an error handler can interrupt one loop and run another before resuming it.
import {
	ForEachCursor,
	VT,
	VbaRuntimeError,
	add,
	cmp,
	letAs,
	notSupported,
	scalar,
	toDbl,
	vInt,
	type Value,
} from 'vba-interpreter/runtime';
import type { VbaTypeName } from '../bridge/types';
import { countAs, countedType, counterVt } from './for-bounds';
import { dropLoop, syncObjects } from './lifetime';
import { refusedElement, type AnyClass } from './object-checks';
import { session } from './session';
import { brokenCursor, keeping } from './broken-loop';
import { ArrayCursor, endLast, leftOpen } from './loop-cursor';
import { checkVariable, each, type EachMode } from './loops';
import type { Ref } from './types';
import { fromStored, fromVariant, toValue, type Variant } from './values';

interface Counter {
	readonly place: Ref<Variant>;
	readonly vt: number;
	readonly end: Value;
	readonly step: Value;
}

function store(loop: Counter, value: Value): boolean {
	const s = session();
	const variant = loop.vt === VT.Variant;
	const current = variant ? value : letAs(loop.vt, value, s);
	loop.place.value = variant ? fromVariant(current) : fromStored(current);
	const order = cmp(current, loop.end, 0, true, s);
	// The counter keeps its value when the end is Null.
	if (order === null) throw new VbaRuntimeError(94);
	return toDbl(loop.step, s) >= 0 ? order <= 0 : order >= 0;
}

/** Values saved across the switch iterations of a resumable procedure. */
class MachineState {
	readonly selected: Variant[] = [];
	private readonly counters = new Map<number, Counter>();
	private readonly cursors = new Map<number, ForEachCursor | Iterator<Variant>>();
	/** The loops over a value that no variable holds. */
	private readonly copying = new Set<number>();

	/** Array cursors own the runtime's ReDim lock. Project enumerators use
	 * the same lookup as structured For Each loops, including _NewEnum. */
	openEach(slot: number, collection: Variant, mode?: EachMode, into?: Ref<Variant>): void {
		endLast(this.cursors.get(slot));
		try {
			checkVariable(into);
			const value = toValue(collection);
			const cursor =
				value.vt < VT.Array
					? each(collection, undefined, mode)[Symbol.iterator]()
					: new ArrayCursor(value, this.copying.has(slot));
			this.cursors.set(slot, cursor);
		} catch (error) {
			dropLoop(collection);
			this.cursors.set(slot, brokenCursor(error));
			throw error;
		}
	}

	/** `value`, unless the loop that is about to go over it still walks the last one (error 10). */
	vacant(slot: number, value: Variant): Variant {
		endLast(this.cursors.get(slot));
		return value;
	}

	fetch(slot: number, target: Ref<Variant>, none?: null, ...classes: readonly AnyClass[]): boolean {
		const more = this.next(slot, target, none, classes);
		syncObjects();
		return more;
	}

	private next(
		slot: number,
		target: Ref<Variant>,
		none: null | undefined,
		classes: readonly AnyClass[],
	): boolean {
		const cursor = this.cursors.get(slot);
		if (!cursor) return false;
		const held = (item: Variant): Variant => {
			const refused = none === null ? refusedElement(item, classes) : undefined;
			if (refused?.clears) target.value = none;
			if (refused) throw new VbaRuntimeError(refused.number);
			return item;
		};
		if (cursor instanceof ForEachCursor) {
			const more = cursor.next();
			// The Next of a loop that did not start; the program goes on after it.
			if (!more && cursor.broken) session().err.capture(new VbaRuntimeError(92));
			if (more instanceof Promise) return notSupported('Asynchronous For Each');
			if (cursor.broken) {
				// It empties a Variant only.
				if (!more && none === undefined && !keeping.has(cursor)) target.value = undefined;
				return more;
			}
			target.value = more ? held(fromVariant(cursor.current)) : none;
			return more;
		}
		const result = cursor.next();
		target.value = result.done ? none : held(result.value);
		return !result.done;
	}

	/**
	 * Ends a loop, or makes place for one that is about to start (`opens`; `'copy'` when no variable
	 * holds what it goes over). A loop that a jump left waits for `openEach`.
	 */
	closeEach(slot: number, opens: boolean | 'copy' = false): void {
		const cursor = this.cursors.get(slot);
		if (opens === 'copy') this.copying.add(slot);
		if (opens && leftOpen(cursor)) return;
		if (opens) this.cursors.set(slot, ForEachCursor.broken());
		else this.cursors.delete(slot);
		if (cursor instanceof ForEachCursor) cursor.close();
		else cursor?.return?.();
	}

	closeAll(): void {
		for (const slot of this.cursors.keys()) this.closeEach(slot);
	}

	begin(
		slot: number,
		place: Ref<Variant>,
		type: VbaTypeName,
		first: Variant,
		last: Variant,
		delta?: Variant,
	): boolean {
		const s = session();
		const start = scalar(toValue(first));
		const end = scalar(toValue(last));
		const by = arguments.length < 6 ? undefined : scalar(toValue(delta));
		const variant = type === 'Variant';
		const vt = variant ? countedType(start, end, by) : counterVt(type);
		// The counter of a Variant has its start before the other bounds are converted.
		const bound = (v: Value): Value => (variant ? countAs(vt, v) : letAs(vt, v, s));
		const from = bound(start);
		if (variant) place.value = fromVariant(from);
		const to = bound(end);
		const step = bound(by ?? vInt(1));
		const counter = { place, vt: variant ? VT.Variant : vt, end: to, step };
		this.counters.set(slot, counter);
		return store(counter, from);
	}

	/**
	 * `Next`. A loop whose start failed, or that a jump entered, has no bounds: a Variant counter
	 * raises 92, a declared one counts to 0, by 0 unless it is a whole number without a Step.
	 */
	advance(slot: number, place?: Ref<Variant>, type?: VbaTypeName, steps = false): boolean {
		let counter = this.counters.get(slot);
		if (!counter && place && type) {
			const vt = counterVt(type);
			const by = !steps && (vt === VT.Integer || vt === VT.Long) ? 1 : 0;
			const [end, step] = [0, by].map((n) => letAs(vt, vInt(n), session())) as [Value, Value];
			counter = { place, vt, end, step };
		}
		if (!counter) throw new VbaRuntimeError(92);
		const s = session();
		const variant = counter.vt === VT.Variant;
		const current = toValue(counter.place.value);
		const value = variant ? current : letAs(counter.vt, current, s);
		return store(counter, add(value, counter.step, !variant, s));
	}
}

export function machineState() {
	return new MachineState();
}
