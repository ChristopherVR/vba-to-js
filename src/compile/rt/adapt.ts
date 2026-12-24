// Adapts late-bound calls (`run`, events, class members called through the host object protocol,
// CallByName) to a compiled procedure's native calling convention, described by its `ProcSig`.
import {
	Cell,
	copyValue,
	EMPTY,
	MISSING_CODE,
	tempRef,
	VbaRuntimeError,
	vBool,
	vDbl,
	vInt,
	vLng,
	vStr,
	type Awaits,
	type MaybePromise,
	type Ref,
	type Value,
	type VbaEnv,
} from 'vba-interpreter/runtime';
import type { ParamSig, ProcSig, ReturnSig } from '../abi/signature';
import { ElementRef, FieldRef } from './addresses';
import type { Conversions } from './convert';
import { ConvertedRef, SettledRef, writeBack } from './held-cell';
import { isRef, type LateArg } from './late-arg';
import { isPlace, mustAsk, settled } from './late-settle';
import { isLazy } from './lazy';
import { ParamArray, paramArray } from './param-array';
import { isP } from './promise';
import type { Pins } from './pins';
import { VariableRef } from './variable-ref';

export { isRef, type LateArg, type LateNamed } from './late-arg';

/** A compiled procedure in its native form (raw JS arguments). */
export type NativeProc = (...args: unknown[]) => unknown;

/** A procedure callable with `LateArg`s, answering a `Value` (Empty for a Sub). */
export type LateProc = (args: readonly LateArg[], self?: unknown) => MaybePromise<Value>;

const isMissing = (v: Value): boolean => v.vt === 10 && v.v === MISSING_CODE;

/**
 * Whether what `ref` stands for is of the type `vt` of a ByRef parameter (12, an array or a record
 * takes any). If not, the parameter is a variable of its own type, and the caller's takes its value
 * when the call ends (`ConvertedRef`). A host's own reference is used as it is.
 */
export function fits(ref: Ref, vt: number): boolean {
	if (vt === 12 || vt === 8192 || vt === 36) return true;
	if (ref instanceof VariableRef)
		return !ref.variant && (isLazy(ref) ? ref.peek() : ref.get()).vt === vt;
	if (ref instanceof ElementRef) {
		// An element of a ParamArray is the caller's variable.
		const own = ref.array instanceof ParamArray ? ref.array.variable(ref.at) : null;
		return own ? fits(own, vt) : ref.array.elemVt === vt;
	}
	if (ref instanceof FieldRef) return ref.type?.vt === vt;
	if (ref instanceof ConvertedRef) return ref.vt === vt;
	return !(ref instanceof SettledRef);
}

/** Whether a ByRef Variant parameter stands for a variable of the caller of another type. */
export function ofOtherType(ref: Ref): boolean {
	if (ref instanceof VariableRef) return !ref.variant;
	if (ref instanceof ElementRef) {
		const own = ref.array instanceof ParamArray ? ref.array.variable(ref.at) : null;
		return own ? ofOtherType(own) : ref.array.elemVt !== 12;
	}
	if (ref instanceof FieldRef) return ref.type?.vt !== 12;
	if (ref instanceof SettledRef) return ofOtherType(ref.ref);
	return ref instanceof ConvertedRef && ref.vt !== 12;
}

/** Errors of a value that has no simple value of its own: Nothing, no default member, Null. */
const NO_VALUE: ReadonlySet<number> = new Set([91, 94, 438]);

/**
 * Converts a value for a late-bound call. The call itself refuses one that does not convert with
 * error 13; only a number too large keeps its own. One that `reads` default members meets those that
 * need arguments (450) as well.
 */
export function converting<T>(convert: () => T, reads = false): T {
	const refuse = (e: unknown): never => {
		throw e instanceof VbaRuntimeError && (NO_VALUE.has(e.number) || (reads && e.number === 450))
			? new VbaRuntimeError(13)
			: e;
	};
	try {
		const r = convert();
		return isP(r) ? (r.catch(refuse) as T) : r;
	} catch (e) {
		return refuse(e);
	}
}

export class Adapter {
	constructor(
		private readonly conv: Conversions,
		private readonly env: VbaEnv,
		/** Error 13 for what is no object, or one of another class than the parameter's. */
		private readonly check: (v: Value, className?: string) => Value,
		/** The cell of a value given to a ByRef parameter that can hold an object. */
		private readonly cell: (v: Value) => Ref = tempRef,
		/** Holds what a call is given while an argument's object answers. */
		private readonly pins: Pins | null = null,
		/** Sees each Promise of a host the runtime waits on itself. */
		readonly awaits: Awaits = (p) => p,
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
		const objects = sig.params.some((p) => p.vt === 9 || p.vt === 12);
		const run = (args: readonly LateArg[], self: unknown): MaybePromise<Value> => {
			const native = converting(() => this.nativeArgs(sig, args, rest));
			const refs = places.length > 0 ? this.backs(sig, places, args, native) : native;
			const converts = typed || refs !== native;
			if (withSelf) native.unshift(self);
			const { pins } = this;
			if (pins) pins.late = objects;
			const r = fn(...native);
			if (pins) pins.late = false;
			if (isP(r)) return r.then((x) => this.result(sig.returns, converts ? writeBack(x, refs) : x));
			return this.result(sig.returns, converts ? writeBack(r, refs) : r);
		};
		return (args, self) => {
			if (!mustAsk(sig, args)) return run(args, self);
			if (rest < 0 && args.length > sig.params.length) throw new VbaRuntimeError(450);
			const ask = () => converting(() => settled(sig, args, this.conv.letAs, this.awaits), true);
			const { pins } = this;
			if (!pins?.counting) {
				const given = ask();
				return isP(given) ? given.then((a) => run(a, self)) : run(given, self);
			}
			const me = self ? (self as { readonly value: Value }).value : null;
			return pins.whileAsked(args, me, ask, (given) => run(given, self));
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
			if (!isPlace(ref) || fits(ref, vt)) continue;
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
		// Looking at the class of an As New place does not make its object.
		if (p.vt === 9) this.check(isRef(a) ? (isLazy(a) ? a.peek() : a.get()) : a, p.className);
		// A variable that holds no array is found out where the procedure uses it.
		if (p.vt === 8192 && !(isRef(a) && isPlace(a)) && (isRef(a) ? a.get() : a).vt !== 8192)
			throw new VbaRuntimeError(13);
		// A variable is passed as it is: one of another type is not converted.
		if (p.byRef || p.back) {
			const ref = a instanceof SettledRef ? a.ref : a;
			if (isRef(ref) && isPlace(ref) && !fits(ref, p.vt)) throw new VbaRuntimeError(13);
		}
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
