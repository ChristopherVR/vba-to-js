// What a host gives for a `Declare`d function. A converted value is valid by construction; one that
// already carries the declared type's tag is checked, so a mistake in the host's function cannot
// put 1E+20 or NaN in a Long.
import { VbaRuntimeError, type Value } from 'vba-interpreter/runtime';

const WHOLE: Readonly<Record<number, readonly [number, number]>> = {
	2: [-32_768, 32_767],
	3: [-2_147_483_648, 2_147_483_647],
	17: [0, 255],
};
const INT64 = 2n ** 63n;

/** The JavaScript type of the payload of each `VT.*` scalar. */
const PAYLOADS: Readonly<Record<number, string>> = {
	2: 'number',
	3: 'number',
	4: 'number',
	5: 'number',
	6: 'bigint',
	7: 'number',
	8: 'string',
	10: 'number',
	11: 'boolean',
	14: 'bigint',
	17: 'number',
	20: 'bigint',
};

/** `v` when its payload fits its tag; else error 13, or 6 for a number out of range. */
export function checkedResult(v: Value): Value {
	const payload = (v as { readonly v?: unknown }).v;
	const wanted = PAYLOADS[v.vt];
	if (wanted === undefined) return v;
	if (typeof payload !== wanted) throw new VbaRuntimeError(13);
	const range = WHOLE[v.vt];
	if (range && typeof payload === 'number') {
		if (Number.isNaN(payload)) throw new VbaRuntimeError(13);
		if (payload < range[0] || payload > range[1]) throw new VbaRuntimeError(6);
		if (!Number.isInteger(payload)) throw new VbaRuntimeError(13);
	}
	if ((v.vt === 6 || v.vt === 20) && typeof payload === 'bigint')
		if (payload < -INT64 || payload >= INT64) throw new VbaRuntimeError(6);
	return v;
}
