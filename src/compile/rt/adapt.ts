// Adapts late-bound calls (`run`, events, class members called through the host object protocol,
// CallByName) to a compiled procedure's native calling convention, described by its `ProcSig`.
import {
	Cell,
	copyValue,
	EMPTY,
	MISSING_CODE,
	resolveDefaultMaybe,
	tempRef,
	VbaRuntimeError,
	vBool,
	vDbl,
	vInt,
	vLng,
	vStr,
	type MaybePromise,
	type Ref,
	type Value,
	type VbaEnv,
} from 'vba-interpreter/runtime';
import type { ParamSig, ProcSig, ReturnSig } from '../abi/signature';
import { ElementRef, FieldRef } from './addresses';
import type { Conversions } from './convert';
import { ConvertedRef, SettledRef, writeBack } from './held-cell';
import { isRef, type LateArg, type LateNamed } from './late-arg';
import { paramArray } from './param-array';
import { isP } from './promise';

export { isRef, type LateArg, type LateNamed } from './late-arg';

/** A compiled procedure in its native form (raw JS arguments). */
export type NativeProc = (...args: unknown[]) => unknown;

/** A procedure callable with `LateArg`s, answering a `Value` (Empty for a Sub). */
export type LateProc = (args: readonly LateArg[], self?: unknown) => MaybePromise<Value>;

/** Marks objects that take late-bound arguments with references (compiled class instances). */
export const LATE_TARGET: unique symbol = Symbol('vba-to-js.lateTarget');

export interface LateTarget {
	readonly [LATE_TARGET]: true;
	invoke(
		kind: 'get' | 'call',
		name: string,
		args: readonly LateArg[],
		named?: LateNamed,
	): MaybePromise<Value>;
	storeMember(
		kind: 'let' | 'set',
		name: string,
		args: readonly LateArg[],
		value: Value,
		named?: LateNamed,
	): MaybePromise<void>;
}

export const isLateTarget = (o: object): o is LateTarget => LATE_TARGET in o;

const isMissing = (v: Value): boolean => v.vt === 10 && v.v === MISSING_CODE;

/**
 * The arguments, where an object given to a typed parameter (an index, or a Let's right side,
 * of a late-bound Property Let, say) is read to its simple value first, so a default member that
 * answers later is awaited before the parameter's conversion.
 */
function simpleArgs(sig: ProcSig, args: readonly LateArg[]): MaybePromise<readonly LateArg[]> {
	let out: MaybePromise<LateArg>[] | null = null;
	args.forEach((a, i) => {
		const p = sig.params[i];
		if (!p || p.paramArray || p.vt === 9 || p.vt === 12 || p.vt === 8192) return;
		// A reference that a host made is not read before the procedure reads it.
		const given = isRef(a);
		if (given && p.byRef && !(a instanceof Cell || isPlace(a))) return;
		const v = given ? a.get() : a;
		if (v.vt !== 9) return;
		const ref = given && (p.byRef || p.back) ? a : null;
		const simple = resolveDefaultMaybe(v);
		out ??= [...args];
		out[i] = ref && isPlace(ref) ? SettledRef.of(ref, simple) : simple;
	});
	if (!out) return args;
	const list: MaybePromise<LateArg>[] = out;
	return list.some(isP) ? Promise.all(list) : (list as LateArg[]);
}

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

/** A reference to a variable, an element or a field of the program. */
const isPlace = (ref: Ref): boolean =>
	ref instanceof VariableRef || ref instanceof ElementRef || ref instanceof FieldRef;

/**
 * Whether what `ref` stands for is of the type `vt` of a ByRef parameter (12, an array or a record
 * takes any). If not, the parameter is a variable of its own type, and the caller's takes its value
 * when the call ends (`ConvertedRef`). A host's own reference is used as it is.
 */
export function fits(ref: Ref, vt: number): boolean {
	if (vt === 12 || vt === 8192 || vt === 36) return true;
	if (ref instanceof VariableRef) return !ref.variant && ref.get().vt === vt;
	if (ref instanceof ElementRef) return ref.array.elemVt === vt;
	if (ref instanceof FieldRef) return ref.type?.vt === vt;
	if (ref instanceof ConvertedRef) return ref.vt === vt;
	return !(ref instanceof SettledRef);
}

export class Adapter {
	constructor(
		private readonly conv: Conversions,
		private readonly env: VbaEnv,
		/** Error 13 for what is no object, or one of another class than the parameter's. */
		private readonly check: (v: Value, className?: string) => Value,
		/** The cell of a value given to a ByRef parameter that can hold an object. */
		private readonly cell: (v: Value) => Ref = tempRef,
	) {}

	/** Converts a raw JS result of declared type `vt` into a Value. */
	readonly box = (vt: number, x: unknown): Value => {
		switch (vt) {
			case 2:
				return vInt(x as number);
			case 3:
				return vLng(x as number);
			case 5:
				return vDbl(x as number);
			case 8:
				return vStr(x as string);
			default:
				return vBool(x as boolean);
		}
	};

	/** Converts a Value to the raw JS form of declared type `vt`. */
	readonly unbox = (vt: number, v: Value): unknown => {
		const c = this.conv;
		switch (vt) {
			case 2:
				return c.toInt(v);
			case 3:
				return c.toLng(v);
			case 5:
				return c.toDbl(v);
			case 8:
				return c.toStr(v);
			default:
				return c.toBool(v);
		}
	};

	/** A Value stored into a Value-held variable of type `vt` (12: a copy). */
	readonly store = (vt: number, v: Value): Value =>
		vt === 12 || vt === 36 ? copyValue(v) : this.conv.letAs(vt, v);

	/** `ref`, whose value `v` converts to `vt`: a copy holds the converted value. */
	convertedRef(ref: Ref, vt: number, v: Value): Ref {
		const stored = vt === 8192 ? v : this.store(vt, v);
		return ref instanceof Cell ? tempRef(stored) : ref;
	}

	/** The parameter of type `vt` that stands for `ref`, a variable of another type holding `v`. */
	converted(ref: Ref, vt: number, v: Value): Ref {
		return new ConvertedRef(ref, vt, vt === 9 ? v : this.store(vt, v));
	}

	/** The cell of a value given to a ByRef parameter of type `vt`. */
	private temporary(v: Value, vt: number): Ref {
		return vt === 9 || vt === 12 || vt === 8192 || vt === 36 ? this.cell(v) : tempRef(v);
	}

	/** An array index from a Value. */
	readonly index = (v: Value): number => this.conv.toLng(v);

	/** Wraps a native procedure; `withSelf` prepends the instance (class module members). */
	lateBound(fn: NativeProc, sig: ProcSig, withSelf: boolean): LateProc {
		const places = sig.params.flatMap((p, i) => (p.back ? [i] : []));
		// A Variant, an array or a record takes any variable as it is.
		const rest = sig.params.findIndex((p) => p.paramArray);
		const typed = sig.params.some((p) => p.byRef && ![12, 8192, 36].includes(p.vt));
		const run = (args: readonly LateArg[], self: unknown): MaybePromise<Value> => {
			const native = this.nativeArgs(sig, args, rest);
			const refs = places.length > 0 ? this.backs(sig, places, args, native) : native;
			const converts = typed || refs !== native;
			if (withSelf) native.unshift(self);
			const r = fn(...native);
			if (isP(r)) return r.then((x) => this.result(sig.returns, converts ? writeBack(x, refs) : x));
			return this.result(sig.returns, converts ? writeBack(r, refs) : r);
		};
		return (args, self) => {
			const settled = simpleArgs(sig, args);
			return isP(settled) ? settled.then((a) => run(a, self)) : run(settled, self);
		};
	}

	/**
	 * `native` and what the variables given to the ByRef parameters `places`, which travel by value,
	 * take when the call ends.
	 */
	private backs(
		sig: ProcSig,
		places: readonly number[],
		args: readonly LateArg[],
		native: readonly unknown[],
	): readonly unknown[] {
		let out: unknown[] | null = null;
		for (const i of places) {
			const a = args[i];
			if (!a || !isRef(a)) continue;
			const { vt } = sig.params[i] as ParamSig;
			const v = a.get();
			const settled = a instanceof SettledRef;
			if (v.vt === vt && !settled) continue;
			const ref = settled ? a.ref : a;
			if (!isPlace(ref)) continue;
			(out ??= [...native]).push(this.converted(ref, vt, v));
		}
		return out ?? native;
	}

	private result(ret: ReturnSig | null, x: unknown): Value {
		if (!ret) return EMPTY;
		return ret.repr === 'raw' ? this.box(ret.vt, x) : (x as Value);
	}

	/** `rest`: the place of the ParamArray, or -1. */
	private nativeArgs(sig: ProcSig, args: readonly LateArg[], rest: number): unknown[] {
		const out: unknown[] = [];
		const params = sig.params;
		const fixed = rest < 0 ? params.length : rest;
		if (rest < 0 && args.length > fixed) throw new VbaRuntimeError(450);
		for (let i = 0; i < fixed; i++) out.push(this.nativeArg(params[i] as ParamSig, args[i]));
		if (rest < 0) return out;
		// A Property Let or Set has its value after the ParamArray.
		const after = params.slice(rest + 1);
		const end = Math.max(rest, args.length - after.length);
		out.push(paramArray(args.slice(rest, end), this.env));
		after.forEach((p, i) => out.push(this.nativeArg(p, args[end + i])));
		return out;
	}

	private nativeArg(p: ParamSig, a: LateArg | undefined): unknown {
		if (a === undefined || (!isRef(a) && isMissing(a))) {
			if (!p.optional) throw new VbaRuntimeError(449);
			return undefined;
		}
		if (p.vt === 9) this.check(isRef(a) ? a.get() : a, p.className);
		// A variable that holds no array is found out where the procedure uses it.
		if (p.vt === 8192 && !(isRef(a) && isPlace(a)) && (isRef(a) ? a.get() : a).vt !== 8192)
			throw new VbaRuntimeError(13);
		if (p.byRef) {
			if (isRef(a) && !fits(a, p.vt))
				return this.converted(a instanceof SettledRef ? a.ref : a, p.vt, a.get());
			if (isRef(a)) return p.checked ? this.convertedRef(a, p.vt, a.get()) : a;
			return this.temporary(p.vt === 8192 ? copyValue(a) : this.store(p.vt, a), p.vt);
		}
		const v = isRef(a) ? a.get() : a;
		if (p.repr === 'raw') return this.unbox(p.vt, v);
		if (p.vt === 12 || p.vt === 8192) return copyValue(v);
		return this.conv.letAs(p.vt, v);
	}
}
