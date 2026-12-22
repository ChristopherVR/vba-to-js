// A ParamArray ([MS-VBAL] 5.3.1.5, 5.3.1.11): a Variant array whose elements stand for the caller's
// variables, so the callee reads their present values and `args(0) = 1` changes the caller's
// variable. Arguments that are not variables are plain elements. Resizing or erasing the array, or
// assigning it to another variable, breaks the link: what remains are values.
import {
	arrayOf,
	MISSING,
	VbaArray,
	type Bound,
	type Ref,
	type Value,
	type VbaEnv,
} from 'vba-interpreter/runtime';
import { isRef, type LateArg } from './late-arg';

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
			if (ref) this.data[i] = ref.get();
		}
		return this;
	}

	/** The arguments that are no variables of the caller. */
	plain(): Value[] {
		return this.data.filter((_, i) => !this.links[i]);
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

	override get1(index: number): Value {
		return this.get([index]);
	}

	override set(indices: readonly number[], value: Value): void {
		const link = this.link(indices);
		if (!link) return super.set(indices, value);
		link.ref.set(value);
		this.data[link.at] = link.ref.get();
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
