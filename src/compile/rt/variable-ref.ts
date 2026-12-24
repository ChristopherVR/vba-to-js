// References to the variables of the program, as generated code passes them.
import { copyValue, type MaybePromise, type Ref, type Value } from 'vba-interpreter/runtime';
import { ensured, type LazyPlace } from './lazy';
import { letHeld, type PutPlace } from './object-let';
import { sy } from './promise';

/** A variable of the program given by reference. */
export class VariableRef implements Ref {
	constructor(
		readonly get: () => Value,
		private readonly store: (v: Value) => void,
		/** Declared As Variant, in a program where that decides how a ByRef parameter takes it. */
		readonly variant = false,
	) {}

	set(v: Value): void {
		this.store(copyValue(v));
	}
}

/** A variable declared as an object: a value that is none goes to its object's default member. */
export class ObjectRef extends VariableRef implements PutPlace {
	override set(v: Value): void {
		sy(this.put(v));
	}
	put(v: Value): MaybePromise<void> {
		return v.vt === 9 ? super.set(v) : letHeld(this.get(), v);
	}
}

/** A variable declared As New: `peek` is what it holds without making its object. */
export class LazyRef extends ObjectRef implements LazyPlace {
	constructor(
		readonly peek: () => Value,
		store: (v: Value) => void,
		private readonly create: () => MaybePromise<Value>,
	) {
		super(() => sy(this.ensure()), store);
	}

	ensure(): MaybePromise<Value> {
		const v = this.peek();
		return v.vt === 9 && v.v === null ? ensured(this, this.create) : v;
	}
}
