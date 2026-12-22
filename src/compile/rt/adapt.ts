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
import type { Conversions } from './convert';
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
 * The arguments, where an object given to a typed ByVal parameter (a Let's right side through a
 * late-bound Property Let, say) is read to its simple value first, so a default member that
 * answers later is awaited before the parameter's conversion.
 */
function simpleArgs(
	sig: ProcSig,
	args: readonly LateArg[],
	typedRefs: boolean,
): MaybePromise<readonly LateArg[]> {
	let out: MaybePromise<LateArg>[] | null = null;
	args.forEach((a, i) => {
		const p = sig.params[i];
		if (!p || (p.byRef && !typedRefs) || p.paramArray || isRef(a) || a.vt !== 9) return;
		if (p.vt === 9 || p.vt === 12 || p.vt === 8192) return;
		out ??= [...args];
		out[i] = resolveDefaultMaybe(a);
	});
	if (!out) return args;
	const list: MaybePromise<LateArg>[] = out;
	return list.some(isP) ? Promise.all(list) : (list as LateArg[]);
}

export class Adapter {
	/**
	 * A value given to a ByRef parameter is converted to its type here, as a ByVal one is. Debug
	 * builds need it: there every ByRef parameter is a reference, also those an ordinary build
	 * passes by value.
	 */
	typedRefs = false;

	constructor(
		private readonly conv: Conversions,
		private readonly env: VbaEnv,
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

	/** An array index from a Value. */
	readonly index = (v: Value): number => this.conv.toLng(v);

	/** Wraps a native procedure; `withSelf` prepends the instance (class module members). */
	lateBound(fn: NativeProc, sig: ProcSig, withSelf: boolean): LateProc {
		const run = (args: readonly LateArg[], self: unknown): MaybePromise<Value> => {
			const native = this.nativeArgs(sig, args);
			if (withSelf) native.unshift(self);
			const r = fn(...native);
			return isP(r) ? r.then((x) => this.result(sig.returns, x)) : this.result(sig.returns, r);
		};
		return (args, self) => {
			const settled = simpleArgs(sig, args, this.typedRefs);
			return isP(settled) ? settled.then((a) => run(a, self)) : run(settled, self);
		};
	}

	private result(ret: ReturnSig | null, x: unknown): Value {
		if (!ret) return EMPTY;
		return ret.repr === 'raw' ? this.box(ret.vt, x) : (x as Value);
	}

	private nativeArgs(sig: ProcSig, args: readonly LateArg[]): unknown[] {
		const out: unknown[] = [];
		const params = sig.params;
		const last = params[params.length - 1];
		const hasRest = last?.paramArray === true;
		const fixed = hasRest ? params.length - 1 : params.length;
		if (!hasRest && args.length > fixed) throw new VbaRuntimeError(450);
		for (let i = 0; i < fixed; i++) {
			out.push(this.nativeArg(params[i] as ParamSig, args[i]));
		}
		if (hasRest) {
			out.push(paramArray(args.slice(fixed), this.env));
		}
		return out;
	}

	private nativeArg(p: ParamSig, a: LateArg | undefined): unknown {
		if (a === undefined || (!isRef(a) && isMissing(a))) {
			if (!p.optional) throw new VbaRuntimeError(449);
			return undefined;
		}
		if (p.byRef) {
			if (isRef(a)) return p.checked ? this.convertedRef(a, p.vt, a.get()) : a;
			return tempRef(this.typedRefs && p.vt !== 8192 ? this.store(p.vt, a) : copyValue(a));
		}
		const v = isRef(a) ? a.get() : a;
		if (p.repr === 'raw') return this.unbox(p.vt, v);
		if (p.vt === 12 || p.vt === 8192) return copyValue(v);
		return this.conv.letAs(p.vt, v);
	}
}
