// Storage for generated code: ByRef reference cells, arrays, ReDim, user-defined types and value
// copies. Arrays and UDTs are the runtime's own `VbaArray` and `Udt`, so values cross freely
// between generated code, the library and host objects.
import {
	arrayOf,
	assignArray,
	assignRecord,
	copyValue,
	defineUdt,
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
import { ElementRef, FieldRef, LazyElementRef } from './addresses';
import { LazyRef, ObjectRef, VariableRef } from './variable-ref';
import type { LateArg } from './late-arg';
import { ofClass } from './class-values';
import { ParamArray, paramArray, whole } from './param-array';

/** Pairs `[lo1, hi1, lo2, hi2, ...]` as runtime bounds. */
function boundsOf(flat: readonly number[]): Bound[] {
	if (flat.length % 2 !== 0) throw new VbaRuntimeError(9);
	const out: Bound[] = [];
	for (let i = 0; i < flat.length; i += 2)
		out.push({ lo: flat[i] as number, hi: flat[i + 1] as number });
	return out;
}

const elementCount = (flat: readonly number[]): number =>
	boundsOf(flat).reduce((n, { lo, hi }) => n * Math.max(0, hi - lo + 1), 1);

/** An element type whose values can hold an object. */
const holdsObjects = (elemVt: number): boolean => elemVt === 9 || elemVt === 12 || elemVt === 36;

/** The type of an array's records, the width of its strings, or the class of its objects. */
type ElementInit = UdtType | number | string;

/** The array of a record's field belongs to the record, not to a variable. */
const unowned = (make: () => VbaArray) => (): VbaArray => {
	const a = make();
	a.releaseAll();
	return a;
};

export class Storage {
	constructor(
		private readonly conv: Conversions,
		/** The session: locale and limits of element coercion and allocation. */
		private readonly env: VbaEnv,
		/** Arrays that can hold objects count their references (lifetimes on). */
		private readonly counting = false,
	) {}

	/** A reference over a getter and setter (a variable passed ByRef). */
	readonly ref = (get: () => Value, set: (v: Value) => void, variant?: boolean): Ref =>
		new VariableRef(get, set, variant);
	/** A reference to a variable declared as an object. */
	readonly refO = (get: () => Value, set: (v: Value) => void): Ref => new ObjectRef(get, set);
	/** A reference to a variable declared As New: whoever reads it without an object makes one. */
	readonly refN = (
		peek: () => Value,
		set: (v: Value) => void,
		create: () => MaybePromise<Value>,
	): Ref => new LazyRef(peek, set, create);
	/** A temporary reference for an expression passed ByRef. */
	readonly tmp = (v: Value): Ref => tempRef(v);
	readonly elemRef = (a: VbaArray, indices: readonly number[]): Ref => new ElementRef(a, indices);
	readonly fieldRef = (u: Udt, field: string): Ref => new FieldRef(u, field);
	/** A record's field declared As New, with its object. */
	readonly fieldN = (u: Udt, field: string): MaybePromise<Value> => new FieldRef(u, field).ensure();
	/** The value an assignment stores (arrays and UDTs copied). */
	readonly copy = (v: Value): Value => copyValue(v);

	/** An array index from a Value (rounded to Long, error 13 or 6 as VBA raises). */
	readonly ix = (v: Value): number => this.conv.toLng(v);
	/** An array index from a raw Double. */
	readonly ixD = (x: number): number => this.conv.dToLng(x);

	/**
	 * A new array for a variable, which owns it (`ArrayOptions.counting`): flat lo/hi pairs (null for a dynamic array).
	 */
	readonly arr = (
		elemVt: number,
		bounds: readonly number[] | null,
		fixed: boolean,
		init?: ElementInit,
	): VbaArray => this.array(elemVt, bounds, fixed, init, this.counting && holdsObjects(elemVt));

	private array(
		elemVt: number,
		bounds: readonly number[] | null,
		fixed: boolean,
		init: ElementInit | undefined,
		counting: boolean,
	): VbaArray {
		return new VbaArray(elemVt, bounds ? boundsOf(bounds) : [], {
			fixed,
			env: this.env,
			counting,
			...(typeof init === 'number' ? { fixedStringLength: init } : {}),
			...(typeof init === 'string' ? { cast: ofClass(init) } : {}),
			// What each record holds counts for the size of the array.
			...(typeof init === 'object'
				? { init: () => vUdt(init.create()), elementSize: init.size }
				: {}),
		});
	}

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
		return new LazyElementRef(a, indices, create).ensure();
	};
	/** An element of a ParamArray, whose variable may be declared As New. */
	readonly elN = (a: VbaArray, indices: readonly number[]): MaybePromise<Value> =>
		a instanceof ParamArray ? a.ensure(indices) : a.get(indices);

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
		init?: ElementInit,
	): Value => {
		if (v.vt === 8192) {
			// A For Each walks it.
			if (v.v.held > 0) throw new VbaRuntimeError(10);
			// Preserve keeps the elements, so also their type (plain Basic does not check).
			if (preserve && typed === true && v.v.rank > 0 && v.v.elemVt !== elemVt)
				throw new VbaRuntimeError(13);
		}
		if (v.vt === 8192 && preserve) {
			// In a Variant, ReDim Preserve may also change the last lower bound.
			v.v.redim(boundsOf(bounds), preserve, true);
			return v;
		}
		// Without an As clause the array in a Variant keeps its element type.
		return vArr(
			this.array(v.vt === 8192 && !typed ? v.v.elemVt : elemVt, bounds, false, init, false),
		);
	};

	/** What a parameter declared as an array takes: an array, or text for one of Bytes (13 otherwise). */
	readonly arrFor = (elemVt: number, v: Value): Value => {
		if (v.vt === 8192) return v;
		if (elemVt !== 17 || v.vt !== 8) throw new VbaRuntimeError(13);
		return { vt: 8192, v: assignArray(elemVt, v, this.env) };
	};

	/**
	 * Whole-array assignment to an array variable (`a = b`); the old array's objects go. Through a
	 * ByRef Variant (`lent`), any value but an object and an array of the same type is error 458.
	 */
	readonly assignArr = (elemVt: number, v: Value, old?: VbaArray, lent = false): VbaArray => {
		if (lent && v.vt !== 9 && (v.vt !== 8192 || v.v.elemVt !== elemVt))
			throw new VbaRuntimeError(458);
		if (old?.fixed) throw new VbaRuntimeError(13, "Can't assign to array");
		// The element types have to match, so an array of Variants takes no other kind of array.
		if (v.vt === 8192 && v.v.elemVt !== elemVt) throw new VbaRuntimeError(13);
		if (old && old.held > 0) {
			// Error 10 while a For Each walks it, unless it is given itself.
			if (v.vt !== 8192 || v.v !== old) throw new VbaRuntimeError(10);
			return old;
		}
		const next = assignArray(elemVt, v, this.env, old?.fixedStringLength);
		if (!this.counting) return next;
		next.retain();
		old?.release();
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
	 * Declares a user-defined type from flat field entries: name, VT, fixed length, the class of an
	 * object or the bounds of an array (or null), the type of a record or of an array's records (or
	 * null), the factory of an array field, or of the object of one declared As New (or null), then
	 * the next field. When objects are counted, `elements` has
	 * the element VT of each field that is an array.
	 */
	readonly udt = (
		name: string,
		flat: readonly unknown[],
		elements: readonly (number | null)[] = [],
	): UdtType => {
		const fields: UdtField[] = [];
		for (let i = 0; i + 4 < flat.length; i += 5) {
			const detail = flat[i + 2] as number | string | readonly number[] | null;
			const type = flat[i + 3] as UdtType | null;
			const make = flat[i + 4] as (() => unknown) | null;
			fields.push({
				name: String(flat[i]),
				vt: flat[i + 1] as number,
				...(typeof detail === 'number' ? { fixedLength: detail } : {}),
				...(typeof detail === 'string' ? { cast: ofClass(detail) } : {}),
				...(Array.isArray(detail) ? { count: elementCount(detail) } : {}),
				...(type ? { type } : {}),
				...(make && flat[i + 1] === 9 ? { create: make as () => Value } : {}),
				...(make && flat[i + 1] === 8192 ? { array: unowned(make as () => VbaArray) } : {}),
				...(elements[i / 5] != null ? { elementVt: elements[i / 5] as number } : {}),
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

	/** What a parameter of a record type takes from a Variant or an object: 13 for any other value. */
	readonly udtArg = (t: UdtType, v: Value): Value => {
		if (v.vt !== 36 || v.v.type !== t) throw new VbaRuntimeError(13);
		return copyValue(v);
	};

	/** A new value of a user-defined type. */
	readonly newUdt = (t: UdtType): Value => vUdt(t.create());
}
