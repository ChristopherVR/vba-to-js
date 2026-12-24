// Cells for ByRef arguments that stand for no variable of the caller, or for one of another type.
import {
	release,
	retain,
	tempRef,
	type MaybePromise,
	type Ref,
	type Value,
} from 'vba-interpreter/runtime';
import { putRef } from './object-let';
import { isP } from './promise';

/**
 * The storage of a ByRef argument that names no variable. It counts the reference it holds once an
 * activation adopts it: a call that never starts holds nothing.
 */
export class HeldCell implements Ref {
	private readonly cell: Ref;
	private counts = false;
	constructor(value: Value) {
		this.cell = tempRef(value);
	}
	/** True for the first activation that takes it; the ones it passes it on to borrow it. */
	adopt(): boolean {
		if (this.counts) return false;
		this.counts = true;
		retain(this.cell.get());
		return true;
	}
	readonly get = (): Value => this.cell.get();
	readonly set = (next: Value): void => {
		const old = this.cell.get();
		// The cell stores its own copy of an array or a record.
		this.cell.set(next);
		if (!this.counts) return;
		retain(this.cell.get());
		release(old);
	};
}

/**
 * A ByRef parameter of type `vt` given the variable `to` of another type: the procedure's own
 * variable, which `to` takes the value of when the call ends (`writeBack`).
 */
export class ConvertedRef extends HeldCell {
	constructor(
		readonly to: Ref,
		readonly vt: number,
		value: Value,
	) {
		super(value);
	}
}

/**
 * Ends a call that returned `result`: the variables of another type than their ByRef parameters
 * take the parameters' values. Each is stored; the first error is the caller's.
 */
export function writeBack<T>(result: T, refs: readonly unknown[]): T {
	let failure: { readonly error: unknown } | undefined;
	for (const ref of refs) {
		if (!(ref instanceof ConvertedRef)) continue;
		try {
			ref.to.set(ref.get());
		} catch (error) {
			failure ??= { error };
		}
	}
	if (failure) throw failure.error;
	return result;
}

/** A variable given by reference whose object has had its default member read. */
export class SettledRef implements Ref {
	constructor(
		readonly ref: Ref,
		readonly value: Value,
	) {}
	get(): Value {
		return this.value;
	}
	set(v: Value): void {
		this.ref.set(v);
	}
	put(v: Value): MaybePromise<void> {
		return putRef(this.ref, v);
	}
	static of(ref: Ref, value: MaybePromise<Value>): MaybePromise<Ref> {
		return isP(value) ? value.then((v) => new SettledRef(ref, v)) : new SettledRef(ref, value);
	}
}
