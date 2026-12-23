// Arguments of a late-bound call whose object may answer later: the default member a typed
// parameter reads, or the Class_Initialize of an As New place passed by value. They are read before
// the call, from left to right, so an argument before one of them that does not convert raises its
// error first, and a ByVal parameter's value is taken before code runs that may change it. All the
// call was given is held until the procedure has it (`Pins.due`).
import {
	Cell,
	copyValue,
	MISSING_CODE,
	resolveDefaultMaybe,
	type Awaits,
	type MaybePromise,
	type Ref,
	type Value,
} from 'vba-interpreter/runtime';
import type { ParamSig, ProcSig } from '../abi/signature';
import { ElementRef, FieldRef } from './addresses';
import { SettledRef } from './held-cell';
import { isRef, type LateArg } from './late-arg';
import { isLazy, readRef } from './lazy';
import { isP } from './promise';
import { VariableRef } from './variable-ref';

/** A reference to a variable, an element or a field of the program. */
export const isPlace = (ref: Ref): boolean =>
	ref instanceof VariableRef || ref instanceof ElementRef || ref instanceof FieldRef;

/** Neither a Variant nor an object, an array or a record. */
const isScalar = (p: ParamSig): boolean =>
	p.vt !== 9 && p.vt !== 12 && p.vt !== 8192 && p.vt !== 36;

/** The parameter of argument `i`: a Let or Set has its value after a ParamArray. */
export function parameterOf(sig: ProcSig, i: number, count: number): ParamSig | undefined {
	const { params } = sig;
	const rest = params.findIndex((p) => p.paramArray);
	if (rest < 0 || i < rest) return params[i];
	const after = params.length - rest - 1;
	return i >= Math.max(rest, count - after) ? params[params.length - (count - i)] : undefined;
}

/** A reference only a host made: it is not read before the procedure reads it. */
const isHosts = (p: ParamSig, a: Ref): boolean =>
	p.byRef && !(a instanceof Cell) && !(a instanceof SettledRef) && !isPlace(a);

/** Whether `a` has to be read for `p` before the call. Nothing has no default member to read. */
function asks(p: ParamSig | undefined, a: LateArg | undefined): boolean {
	if (!p || a === undefined) return false;
	const scalar = isScalar(p);
	if (!isRef(a)) return scalar && a.vt === 9 && a.v !== null;
	if (!scalar && (p.byRef || !isLazy(a))) return false;
	if (isHosts(p, a)) return false;
	const v = isLazy(a) ? a.peek() : a.get();
	return v.vt === 9 && (v.v === null ? isLazy(a) : scalar);
}

/** Converts a value to a scalar type (`Conversions.letAs`). */
type Convert = (vt: number, v: Value) => Value;

/** An argument taken before a later one runs code: what a ByVal parameter gets is fixed now. */
function taken(p: ParamSig | undefined, a: LateArg, convert: Convert): LateArg {
	if (!p || (isRef(a) && (isLazy(a) || isHosts(p, a)))) return a;
	const byVal = !p.byRef && !p.back;
	const place = isRef(a) && isPlace(a);
	const v = isRef(a) ? a.get() : a;
	if (!isScalar(p)) return byVal && place ? copyValue(v) : a;
	if (v.vt === 10 && v.v === MISSING_CODE) return a;
	// One that does not convert, Nothing included, is the error of the call, whatever comes after it.
	const converted = convert(p.vt, v);
	return byVal || !place ? converted : a;
}

export const mustAsk = (sig: ProcSig, args: readonly LateArg[]): boolean => {
	for (let i = 0; i < args.length; i++) {
		const a = args[i] as LateArg;
		if (!isRef(a) && a.vt !== 9) continue;
		if (asks(parameterOf(sig, i, args.length), a)) return true;
	}
	return false;
};

/** The arguments with the objects that have to answer first read, in order. */
export function settled(
	sig: ProcSig,
	args: readonly LateArg[],
	convert: Convert,
	awaits?: Awaits,
): MaybePromise<readonly LateArg[]> {
	const out = [...args];
	const param = (i: number) => parameterOf(sig, i, args.length);
	const from = (start: number): MaybePromise<readonly LateArg[]> => {
		let at = start;
		while (at < out.length && !asks(param(at), out[at])) at++;
		if (at === out.length) return out;
		for (let i = start; i < at; i++) out[i] = taken(param(i), out[i] as LateArg, convert);
		const r = answer(param(at) as ParamSig, out[at] as LateArg, awaits);
		if (isP(r))
			return (r as Promise<LateArg>).then((v) => {
				out[at] = v;
				return from(at + 1);
			});
		out[at] = r;
		return from(at + 1);
	};
	return from(0);
}

/** The argument once its object is made and, for a scalar parameter, its default member read. */
function answer(p: ParamSig, a: LateArg, awaits?: Awaits): MaybePromise<LateArg> {
	const read = (v: Value): MaybePromise<LateArg> => {
		if (!isScalar(p) || v.vt !== 9) return a;
		const simple = resolveDefaultMaybe(v, 0, awaits);
		return isRef(a) && isPlace(a) && (p.byRef || p.back) ? SettledRef.of(a, simple) : simple;
	};
	const v = isRef(a) ? readRef(a) : a;
	return isP(v) ? v.then(read) : read(v);
}
