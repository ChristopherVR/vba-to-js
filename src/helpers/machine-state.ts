// Loop bounds and selectors belong to the procedure invocation. A transfer to
// an error handler can interrupt one loop and run another before resuming it.
import {
	VT,
	VbaRuntimeError,
	add,
	cmp,
	letAs,
	scalar,
	toDbl,
	vInt,
	type Value,
} from 'vba-interpreter/runtime';
import type { VbaTypeName } from '../bridge/types';
import { session } from './session';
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
	return order !== null && (loop.ascending ? order <= 0 : order >= 0);
}

/** Values saved across the switch iterations of a resumable procedure. */
class MachineState {
	readonly selected: Variant[] = [];
	private readonly counters = new Map<number, Counter>();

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
