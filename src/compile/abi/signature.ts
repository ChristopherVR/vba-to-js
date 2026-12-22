// Procedure signatures as the loader sees them. Generated code registers each procedure with an
// encoded signature string, so the runtime can adapt `Value` arguments (from `run`, events, host
// callbacks and late-bound calls) to the native calling convention lowering chose.
//
// Encoding: parameters joined by ",", then ":" and the return. A parameter is
// `<pass><repr><vt>[@class][?][*]`: pass `r` (a Ref) or `v` (a value); repr `R` (a raw JS primitive),
// `V` (a runtime Value); pass `c` (debug builds only) is a Ref where the ordinary build passes a value,
// so the argument must convert to the parameter's type; pass `b` is a value for a ByRef parameter the
// procedure never writes, whose argument of another type still takes the converted value; `@class` the class an object has to be of;
// `?` optional, `*` ParamArray. The return is `R<vt>`, `V<vt>` or empty (a Sub). Example: `vR3,rV12?:R5` is `(ByVal a As Long, Optional ByRef b) As Double`.

/** How a value is held by generated code. */
export type Repr = 'raw' | 'value';

export interface ParamSig {
	readonly byRef: boolean;
	/** A Ref whose value must convert to `vt`, as the value an ordinary build passes does. */
	readonly checked?: boolean;
	/** Received as a value, but declared ByRef: a variable of another type takes it converted. */
	readonly back?: boolean;
	readonly repr: Repr;
	/** The declared `VT.*` type (12 for Variant, 9 for objects, 8192 for arrays). */
	readonly vt: number;
	/** The class an object given to the parameter has to be of, when the runtime checks it. */
	readonly className?: string | undefined;
	readonly optional: boolean;
	readonly paramArray: boolean;
}

export interface ReturnSig {
	readonly repr: Repr;
	readonly vt: number;
}

export interface ProcSig {
	readonly params: readonly ParamSig[];
	/** Null for a Sub (and Property Let/Set). */
	readonly returns: ReturnSig | null;
}

/** The scalar types generated code holds as raw JS primitives. */
export const RAW_VTS: ReadonlySet<number> = new Set([2, 3, 5, 8, 11]);

const reprChar = (r: Repr): string => (r === 'raw' ? 'R' : 'V');

export function encodeSig(sig: ProcSig): string {
	const params = sig.params.map(
		(p) =>
			`${p.byRef ? (p.checked ? 'c' : 'r') : p.back ? 'b' : 'v'}${reprChar(p.repr)}${p.vt}${p.className ? `@${p.className}` : ''}${p.optional ? '?' : ''}${p.paramArray ? '*' : ''}`,
	);
	const ret = sig.returns ? `${reprChar(sig.returns.repr)}${sig.returns.vt}` : '';
	return `${params.join(',')}:${ret}`;
}

const PARAM = /^([rcbv])([RV])(\d{1,4})(?:@([^@,:?*]+))?(\?)?(\*)?$/;
const RETURN = /^([RV])(\d{1,4})$/;

export function decodeSig(text: string): ProcSig {
	const colon = text.lastIndexOf(':');
	if (colon < 0) throw new Error(`Bad signature: ${text}`);
	const head = text.slice(0, colon);
	const tail = text.slice(colon + 1);
	const params = head === '' ? [] : head.split(',').map((p) => decodeParam(p));
	let returns: ReturnSig | null = null;
	if (tail !== '') {
		const m = RETURN.exec(tail);
		if (!m) throw new Error(`Bad return signature: ${tail}`);
		returns = { repr: m[1] === 'R' ? 'raw' : 'value', vt: Number(m[2]) };
	}
	return { params, returns };
}

function decodeParam(text: string): ParamSig {
	const m = PARAM.exec(text);
	if (!m) throw new Error(`Bad parameter signature: ${text}`);
	return {
		byRef: m[1] === 'r' || m[1] === 'c',
		checked: m[1] === 'c',
		...(m[1] === 'b' ? { back: true } : {}),
		repr: m[2] === 'R' ? 'raw' : 'value',
		vt: Number(m[3]),
		...(m[4] ? { className: m[4] } : {}),
		optional: m[5] === '?',
		paramArray: m[6] === '*',
	};
}
