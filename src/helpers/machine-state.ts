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
import { dropLoop, syncObjects } from './lifetime';
import { session } from './session';
import { each } from './loops';
import type { Ref } from './types';
import { fromStored, fromVariant, toValue, type Variant } from './values';

interface Counter {
	readonly place: Ref<Variant>;
	readonly vt: number;
	readonly end: Value;
	readonly step: Value;
	readonly ascending: boolean;
}

function store(loop: Counter, value: Value): boolean {
	const s = session();
	const variant = loop.vt === VT.Variant;
	const current = variant ? value : letAs(loop.vt, value, s);
	loop.place.value = variant ? fromVariant(current) : fromStored(current);
	const order = cmp(current, loop.end, 0, true, s);
	// The counter keeps its value when the end is Null.
	if (order === null) throw new VbaRuntimeError(94);
	return loop.ascending ? order <= 0 : order >= 0;
}

/** Values saved across the switch iterations of a resumable procedure. */
class MachineState {
	readonly selected: Variant[] = [];
	private readonly counters = new Map<number, Counter>();
	private readonly cursors = new Map<number, ForEachCursor | Iterator<Variant>>();

	/** Array cursors own the runtime's ReDim lock. Project enumerators use
	 * the same lookup as structured For Each loops, including _NewEnum. */
	openEach(slot: number, collection: Variant): void {
		try {
			const value = toValue(collection);
			const cursor =
				value.vt === VT.Object && value.v
					? each(collection)[Symbol.iterator]()
					: new ForEachCursor(value);
			this.cursors.set(slot, cursor);
		} catch (error) {
			dropLoop(collection);
			this.cursors.set(slot, ForEachCursor.broken());
			throw error;
		}
	}

	fetch(slot: number, target: Ref<Variant>): boolean {
		const more = this.next(slot, target);
		syncObjects();
		return more;
	}

	private next(slot: number, target: Ref<Variant>): boolean {
		const cursor = this.cursors.get(slot);
		if (!cursor) return false;
		if (cursor instanceof ForEachCursor) {
			const more = cursor.next();
			if (more instanceof Promise) return notSupported('Asynchronous For Each');
			if (more && !cursor.broken) target.value = fromVariant(cursor.current);
			return more;
		}
		const result = cursor.next();
		if (result.done) return false;
		target.value = result.value;
		return true;
	}

	closeEach(slot: number): void {
		const cursor = this.cursors.get(slot);
		this.cursors.delete(slot);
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
		const start = scalar(toValue(first));
		const end = scalar(toValue(last));
		const step = arguments.length < 6 ? vInt(1) : scalar(toValue(delta));
		const vt = type === 'LongPtr' ? VT.LongLong : VT[type];
		const counter = { place, vt, end, step, ascending: toDbl(step, session()) >= 0 };
		this.counters.set(slot, counter);
		return store(counter, start);
	}

	advance(slot: number): boolean {
		const counter = this.counters.get(slot);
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
