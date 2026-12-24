// A ParamArray ([MS-VBAL] 5.3.1.5, 5.3.1.11): a Variant array whose elements stand for the caller's
// variables, so the callee reads their present values and `args(0) = 1` changes the caller's
// variable. Arguments that are not variables are plain elements. Resizing or erasing the array, or
// assigning it to another variable, breaks the link: what remains are values.
import {
	arrayOf,
	MISSING,
	release,
	retain,
	VbaArray,
	type Bound,
	type MaybePromise,
	type Ref,
	type Value,
	type VbaEnv,
} from 'vba-interpreter/runtime';
import { isRef, type LateArg } from './late-arg';
import { isLazy, readRef } from './lazy';
import { putRef } from './object-let';
import { isP } from './promise';

/** A variable's value: only a read of the element itself makes the object of an As New one. */
const valueOf = (ref: Ref): Value => (isLazy(ref) ? ref.peek() : ref.get());

export class ParamArray extends VbaArray {
	private links: (Ref | null)[];

	constructor(
		args: readonly LateArg[],
		private readonly shares: VbaEnv,
	) {
		super(12, [], { env: shares });
		const plain = arrayOf(
			args.map((a) => (isRef(a) ? MISSING : a)),
			0,
			shares,
		);
		this.bounds = plain.bounds;
		this.data = plain.data;
		this.links = args.map((a) => (isRef(a) ? a : null));
		this.refresh();
	}

	/** Brings the elements up to date with the variables they stand for. */
	refresh(): this {
		for (let i = 0; i < this.links.length; i++) {
			const ref = this.links[i];
			if (ref) this.data[i] = valueOf(ref);
		}
		return this;
	}

	/** The elements it holds itself: a variable's value is counted by the variable. */
	protected override get contents(): readonly Value[] {
		return this.links.length === 0 ? this.data : this.data.filter((_, i) => !this.links[i]);
	}

	/** The variables of the caller that elements stand for. */
	get variables(): readonly Ref[] {
		return this.links.filter((ref) => ref !== null);
	}

	/** The arguments that are no variables of the caller. */
	get temporaries(): readonly Value[] {
		return this.contents;
	}

	/** `refresh` writes the elements directly. */
	protected override get tracked(): boolean {
		return false;
	}

	/** The elements become values of its own, for a change that ends the link; undone if it fails. */
	private unlinked(change: () => void): void {
		this.refresh();
		const { links } = this;
		const mirrored = this.owned ? this.data.filter((_, i) => links[i]) : [];
		this.links = [];
		for (const v of mirrored) retain(v);
		try {
			change();
		} catch (e) {
			this.links = links;
			for (const v of mirrored) release(v);
			throw e;
		}
	}

	/** The variable of the caller that an element stands for. */
	variable(indices: readonly number[]): Ref | null {
		return this.link(indices)?.ref ?? null;
	}

	private link(indices: readonly number[]): { ref: Ref; at: number } | null {
		const at = this.offset(indices);
		const ref = this.links[at];
		return ref ? { ref, at } : null;
	}

	override get(indices: readonly number[]): Value {
		const link = this.link(indices);
		return link ? (this.data[link.at] = link.ref.get()) : super.get(indices);
	}

	/** The element, once the variable it stands for has its object when it is declared As New. */
	ensure(indices: readonly number[]): MaybePromise<Value> {
		const link = this.link(indices);
		return link ? readRef(link.ref) : super.get(indices);
	}

	override get1(index: number): Value {
		return this.get([index]);
	}

	override set(indices: readonly number[], value: Value): void {
		const link = this.link(indices);
		if (!link) return super.set(indices, value);
		link.ref.set(value);
		this.data[link.at] = valueOf(link.ref);
	}

	/** `set`, waiting for the property a value goes to when the variable is declared as an object. */
	storeAt(indices: readonly number[], value: Value): MaybePromise<void> {
		const link = this.link(indices);
		if (!link) return super.set(indices, value);
		const stored = (): void => {
			this.data[link.at] = valueOf(link.ref);
		};
		const done = putRef(link.ref, value);
		return isP(done) ? done.then(stored) : stored();
	}

	override set1(index: number, value: Value): void {
		this.set([index], value);
	}

	override redim(bounds: readonly Bound[], preserve = false, inVariant = false): void {
		this.unlinked(() => super.redim(bounds, preserve, inVariant));
	}

	override erase(): void {
		this.unlinked(() => super.erase());
	}

	override shallowCopy(): VbaArray {
		this.refresh();
		const copy = new VbaArray(12, [], { env: this.shares });
		copy.bounds = this.bounds.map((b) => ({ ...b }));
		copy.data = this.data.slice();
		return copy;
	}

	override values(): readonly Value[] {
		return this.refresh().data;
	}
}

/** The ParamArray a call passes: its variables as references, its other arguments as values. */
export const paramArray = (args: readonly LateArg[], env: VbaEnv): Value => ({
	vt: 8192,
	v: new ParamArray(args, env),
});

/** A ParamArray read as a whole: its elements as the caller's variables are now. */
export function whole(v: Value): Value {
	if (v.vt === 8192 && v.v instanceof ParamArray) v.v.refresh();
	return v;
}
