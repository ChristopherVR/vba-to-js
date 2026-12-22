// A ParamArray whose procedure writes to it: elements stand for the caller's variables, as in VBA,
// so `args(0) = 1` reaches the variable. The call passes those as `lateRef(...)`; other arguments
// are plain elements. ReDim and Erase break the link, and a copy holds values.
import { arrayOf, VbaArray, type Bound, type Value } from 'vba-interpreter/runtime';
import { wrapArray } from './array-store';
import { hostArgument, LateReference } from './late-args';
import { session } from './session';
import type { Ref } from './types';
import { codec, fromVariant, toValue, type Variant } from './values';

class LinkedArray extends VbaArray {
	private links: readonly (Ref<Variant> | null)[];

	constructor(args: readonly Variant[]) {
		super(12, [], { env: session() });
		const plain = arrayOf(
			args.map((a) => toValue(hostArgument(a))),
			0,
			session(),
		);
		this.bounds = plain.bounds;
		this.data = plain.data;
		this.links = args.map((a) => (a instanceof LateReference ? a.place : null));
	}

	private refresh(): void {
		this.links.forEach((ref, i) => {
			if (ref) this.data[i] = toValue(ref.value);
		});
	}

	override get(indices: readonly number[]): Value {
		const ref = this.links[this.offset(indices)];
		return ref ? toValue(ref.value) : super.get(indices);
	}

	override get1(index: number): Value {
		return this.get([index]);
	}

	override set(indices: readonly number[], value: Value): void {
		const ref = this.links[this.offset(indices)];
		if (ref) ref.value = fromVariant(value);
		else super.set(indices, value);
	}

	override set1(index: number, value: Value): void {
		this.set([index], value);
	}

	override redim(bounds: readonly Bound[], preserve = false, inVariant = false): void {
		this.refresh();
		super.redim(bounds, preserve, inVariant);
		this.links = [];
	}

	override erase(): void {
		super.erase();
		this.links = [];
	}

	override shallowCopy(): VbaArray {
		this.refresh();
		const copy = new VbaArray(12, [], { env: session() });
		copy.bounds = this.bounds.map((b) => ({ ...b }));
		copy.data = this.data.slice();
		return copy;
	}

	override values(): readonly Value[] {
		this.refresh();
		return this.data;
	}
}

/** `args = paramArray(args)`: the ParamArray of a procedure that writes to it. */
export const paramArray = (args: Variant[]): Variant[] => wrapArray(new LinkedArray(args), codec);
