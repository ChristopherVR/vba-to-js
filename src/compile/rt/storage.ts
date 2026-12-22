// Storage for generated code: ByRef reference cells, arrays, ReDim, user-defined types and value
// copies. Arrays and UDTs are the runtime's own `VbaArray` and `Udt`, so values cross freely
// between generated code, the library and host objects.
import {
	arrayOf,
	assignArray,
	assignRecord,
	copyValue,
	defineUdt,
	escape,
	tempRef,
	VbaArray,
	VbaRuntimeError,
	vArr,
	vLng,
	vUdt,
	type Bound,
	type MaybePromise,
	type Ref,
	type Udt,
	type UdtField,
	type UdtType,
	type Value,
	type VbaEnv,
} from 'vba-interpreter/runtime';
import type { Conversions } from './convert';
import { ElementRef, FieldRef } from './addresses';
import { VariableRef, type LateArg } from './adapt';
import { paramArray, whole } from './param-array';
import { isP } from './promise';

/** Pairs `[lo1, hi1, lo2, hi2, ...]` as runtime bounds. */
function boundsOf(flat: readonly number[]): Bound[] {
	if (flat.length % 2 !== 0) throw new VbaRuntimeError(9);
	const out: Bound[] = [];
	for (let i = 0; i < flat.length; i += 2)
		out.push({ lo: flat[i] as number, hi: flat[i + 1] as number });
	return out;
}

export class Storage {
	constructor(
		private readonly conv: Conversions,
		/** The session: locale and limits of element coercion and allocation. */
		private readonly env: VbaEnv,
		/** Arrays that can hold objects count their references (lifetimes on). */
		private readonly counting = false,
	) {}

	/** A reference over a getter and setter (a variable passed ByRef). */
	readonly ref = (get: () => Value, set: (v: Value) => void): Ref => new VariableRef(get, set);
	/** A temporary reference for an expression passed ByRef. */
	readonly tmp = (v: Value): Ref => tempRef(v);
	readonly elemRef = (a: VbaArray, indices: readonly number[]): Ref => new ElementRef(a, indices);
	readonly fieldRef = (u: Udt, field: string): Ref => new FieldRef(u, field);
	/** A record's field declared As New, with its object. */
	readonly fieldN = (u: Udt, field: string): Value => new FieldRef(u, field).get();
	/** The value an assignment stores (arrays and UDTs copied). */
	readonly copy = (v: Value): Value => copyValue(v);

	/** An array index from a Value (rounded to Long, error 13 or 6 as VBA raises). */
	readonly ix = (v: Value): number => this.conv.toLng(v);
	/** An array index from a raw Double. */
	readonly ixD = (x: number): number => this.conv.dToLng(x);

	/**
	 * A new array: flat lo/hi pairs (null for a dynamic array), with an optional
	 * UDT element factory or a fixed string width.
	 */
	readonly arr = (
		elemVt: number,
		bounds: readonly number[] | null,
		fixed: boolean,
		init?: (() => Value) | number,
	): VbaArray =>
		new VbaArray(elemVt, bounds ? boundsOf(bounds) : [], {
			fixed,
			env: this.env,
			counting: this.counting && (elemVt === 9 || elemVt === 12),
			...(typeof init === 'number' ? { fixedStringLength: init } : init ? { init } : {}),
		});

	/**
	 * An element of a `Dim a(n) As New C` array: read while Nothing, it gets a new object first
	 * (`create` may wait on an asynchronous Class_Initialize).
	 */
	readonly autoEl = (
		a: VbaArray,
		indices: readonly number[],
		create: () => MaybePromise<Value>,
	): MaybePromise<Value> => {
		const v = a.get(indices);
		if (v.vt !== 9 || v.v !== null) return v;
		const store = (o: Value): Value => {
			if (!a.counting) escape(o);
			a.set(indices, o);
			return o;
		};
		const o = create();
		return isP(o) ? o.then(store) : store(o);
	};

	/** A ParamArray: variables (as references) and values. */
	readonly pArr = (args: readonly LateArg[]): Value => paramArray(args, this.env);
	/** A ParamArray read as a whole. */
	readonly whole = whole;

	/** `Array(...)`: a Variant array with lower bound `lo`. */
	readonly arrOf = (values: readonly Value[], lo: number): Value =>
		vArr(arrayOf(values, lo, this.env));

	/** Wraps an array variable as a Value (to pass it on or read it as a Variant). */
	readonly vArr = (a: VbaArray): Value => vArr(a);

	/** The array a Value holds: error 13 when it holds none. */
	readonly arrayOf = (v: Value): VbaArray => {
		if (v.vt !== 8192) throw new VbaRuntimeError(13);
		return v.v;
	};

	/** `ReDim [Preserve] a(...)` of an array variable. */
	readonly redim = (a: VbaArray, bounds: readonly number[], preserve: boolean): VbaArray => {
		a.redim(boundsOf(bounds), preserve);
		return a;
	};

	/** `ReDim` of a Variant: resizes the array it holds, or stores a new Variant array. */
	readonly redimV = (
		v: Value,
		elemVt: number,
		bounds: readonly number[],
		preserve: boolean,
		typed: boolean | 'basic' = false,
		init?: (() => Value) | number,
	): Value => {
		if (v.vt === 8192) {
			// A For Each walks it.
			if (v.v.held > 0) throw new VbaRuntimeError(10);
			// Preserve keeps the elements, so also their type (plain Basic does not check).
			if (preserve && typed === true && v.v.rank > 0 && v.v.elemVt !== elemVt)
				throw new VbaRuntimeError(13);
		}
		if (v.vt === 8192 && (preserve || (!v.v.fixed && !typed))) {
			// In a Variant, ReDim Preserve may also change the last lower bound.
			v.v.redim(boundsOf(bounds), preserve, true);
			return v;
		}
		// Without an As clause the array in a Variant keeps its element type.
		return vArr(this.arr(v.vt === 8192 && !typed ? v.v.elemVt : elemVt, bounds, false, init));
	};

	/** Whole-array assignment to an array variable (`a = b`); the old array's objects go. */
	readonly assignArr = (elemVt: number, v: Value, old?: VbaArray): VbaArray => {
		if (old?.fixed) throw new VbaRuntimeError(13, "Can't assign to array");
		const next = assignArray(elemVt, v, this.env, old?.fixedStringLength);
		old?.releaseAll();
		return next;
	};

	/** `LBound(a[, dim])` of an array variable or a Value holding an array (13 otherwise). */
	readonly lb = (a: VbaArray | Value, dim?: Value): Value =>
		vLng(this.arrayIn(a).lbound(dim === undefined ? 1 : this.conv.toLng(dim)));

	readonly ub = (a: VbaArray | Value, dim?: Value): Value =>
		vLng(this.arrayIn(a).ubound(dim === undefined ? 1 : this.conv.toLng(dim)));

	private arrayIn(a: VbaArray | Value): VbaArray {
		return a instanceof VbaArray ? a : this.arrayOf(a);
	}

	/**
	 * Declares a user-defined type from flat field entries: name, VT, fixed length (or null), the
	 * nested type (or null), the factory of an array field, or of the object of one
	 * declared As New (or null), then the next field.
	 */
	readonly udt = (name: string, flat: readonly unknown[]): UdtType => {
		const fields: UdtField[] = [];
		for (let i = 0; i + 4 < flat.length; i += 5) {
			const fixedLength = flat[i + 2] as number | null;
			const type = flat[i + 3] as UdtType | null;
			const make = flat[i + 4] as (() => unknown) | null;
			fields.push({
				name: String(flat[i]),
				vt: flat[i + 1] as number,
				...(fixedLength !== null ? { fixedLength } : {}),
				...(type ? { type } : {}),
				...(make && flat[i + 1] === 9 ? { create: make as () => Value } : {}),
				...(make && flat[i + 1] === 8192 ? { array: make as () => VbaArray } : {}),
			});
		}
		return defineUdt(name, fields, this.env);
	};
	/**
	 * `a = b` on a UDT variable: b's fields copied into a's storage, which keeps its identity (a
	 * With block or a reference over `a` sees the new fields, as in VBA). 13 for another type.
	 */
	readonly udtInto = (target: Value, source: Value): void => {
		if (target.vt !== 36 || source.vt !== 36 || target.v.type !== source.v.type)
			throw new VbaRuntimeError(13);
		assignRecord(target.v, source.v);
	};

	/** A new value of a user-defined type. */
	readonly newUdt = (t: UdtType): Value => vUdt(t.create());
}
