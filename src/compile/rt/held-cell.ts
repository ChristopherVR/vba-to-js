// Cells for ByRef arguments that stand for no variable of the caller, or for one of another type.
import {
	EMPTY,
	release,
	retain,
	tempRef,
	type MaybePromise,
	type Ref,
	type Value,
} from 'vba-interpreter/runtime';
import type { ElementRef } from './addresses';
import { letHeld, putRef } from './object-let';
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
 * A ByRef Variant parameter given the variable `to`, declared as a class: `p = 5` is a Let to the
 * object it holds, and `to` takes what it holds when the call ends. (One declared As Object is the
 * parameter itself.)
 */
export class LentRef extends ConvertedRef {
	constructor(to: Ref, value: Value) {
		super(to, 9, value);
	}
	put(value: Value): MaybePromise<void> {
		return value.vt === 9 ? this.set(value) : letHeld(this.get(), value);
	}
}

/**
 * An array element given to a ParamArray before an argument that may clear the array: it locks and
 * holds nothing meanwhile.
 */
export class KeptRef implements Ref {
	private readonly was: Value;
	constructor(
		readonly element: ElementRef,
		/** The Variant the array is in, which may take another value. */
		private readonly holder: (() => Value) | null,
	) {
		this.was = element.get();
	}
	readonly get = (): Value => this.element.get();
	readonly set = (v: Value): void => this.element.set(v);
	/** Whether the element is there no more, and then what the parameter holds. */
	left(): Value | null {
		const { array, at } = this.element;
		try {
			array.offset(at);
			const held = this.holder?.();
			return held && !(held.vt === 8192 && held.v === array) ? EMPTY : null;
		} catch {
			return array.elemVt === 12 ? EMPTY : this.was;
		}
	}
}

/**
 * Ends a call that returned `result`: the variables of another type than their ByRef parameters
 * take the parameters' values. Each is stored; the first error is the caller's. `replaced` is given
 * the values that go.
 */
export function writeBack<T>(
	result: T,
	refs: readonly unknown[],
	replaced?: (old: Value) => void,
): T {
	let failure: { readonly error: unknown } | undefined;
	for (const ref of refs) {
		if (!(ref instanceof ConvertedRef)) continue;
		const old = replaced && ref.vt === 9 ? ref.to.get() : null;
		try {
			ref.to.set(ref.get());
			if (old) replaced?.(old);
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
