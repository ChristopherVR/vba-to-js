// A ParamArray whose procedure writes to it: elements stand for the caller's variables, as in VBA,
// so `args(0) = 1` reaches the variable. The call passes those as `lateRef(...)`; other arguments
// are plain elements. ReDim and Erase break the link, and a copy holds values.
import { release, retain, VbaArray, type Bound, type Value } from 'vba-interpreter/runtime';
import { wrapArray } from './array-store';
import { VARIABLE_AT } from './byref';
import { hostArgument, LateReference } from './late-args';
import { session } from './session';
import type { Ref } from './types';
import { codec, fromVariant, toValue, type Variant } from './values';

class LinkedArray extends VbaArray {
	private links: readonly (Ref<Variant> | null)[];

	constructor(args: readonly Variant[]) {
		super(12, [], { env: session() });
		this.bounds = [{ lo: 0, hi: args.length - 1 }];
		// An array made for the call is the element itself, not a copy.
		this.data = args.map((a) => toValue(hostArgument(a)));
		this.links = args.map((a) => (a instanceof LateReference ? a.place : null));
	}

	/** The elements it holds itself: a variable of the caller holds its own value. */
	protected override get contents(): readonly Value[] {
		return this.data.filter((_, i) => !this.links[i]);
	}

	/** `refresh` writes the elements directly. */
	protected override get tracked(): boolean {
		return false;
	}

	/** For a change that ends the link, the elements become its own values; not if it fails. */
	private unlinked(change: () => void): void {
		this.refresh();
		const { links } = this;
		const mirrored = this.owned ? this.data.filter((_, i) => links[i]) : [];
		this.links = [];
		mirrored.forEach(retain);
		try {
			change();
		} catch (error) {
			this.links = links;
			mirrored.forEach(release);
			throw error;
		}
	}

	private refresh(): void {
		this.links.forEach((ref, i) => {
			if (ref) this.data[i] = toValue(ref.value);
		});
	}

	/** The variable of the caller that an element stands for. */
	[VARIABLE_AT](indices: readonly number[]): Ref<Variant> | null {
		return this.links[this.offset(indices)] ?? null;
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
		this.unlinked(() => super.redim(bounds, preserve, inVariant));
	}

	override erase(): void {
		this.unlinked(() => super.erase());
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
		return super.values();
	}
}

/** `args = paramArray(args)`: the ParamArray of a procedure that writes to it. */
export const paramArray = (args: Variant[]): Variant[] => wrapArray(new LinkedArray(args), codec);
