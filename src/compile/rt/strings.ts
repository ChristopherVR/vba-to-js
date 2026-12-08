// The string statements: `Mid(s, start[, n]) = r`, `LSet s = r` and `RSet s = r`. Each returns the
// new String Value the generated code stores back into the target.
import { midAssign, midBAssign, vStr, type Value, type VbaSession } from 'vba-interpreter/runtime';
import type { Conversions } from './convert';

export class StringStatements {
	constructor(
		private readonly session: VbaSession,
		private readonly conv: Conversions,
	) {}

	readonly midSet = (target: Value, start: Value, length: Value | undefined, r: Value): Value =>
		midAssign(target, start, length, r, this.session);

	readonly midBSet = (target: Value, start: Value, length: Value | undefined, r: Value): Value =>
		midBAssign(target, start, length, r, this.session);

	/** `LSet`: left-aligned in the target's current length, padded with spaces or cut. */
	readonly lset = (target: Value, r: Value): Value => this.align(target, r, false);

	/** `RSet`: right-aligned; a longer value keeps its leftmost characters. */
	readonly rset = (target: Value, r: Value): Value => this.align(target, r, true);

	private align(target: Value, r: Value, right: boolean): Value {
		const n = this.conv.toStr(target).length;
		const s = this.conv.toStr(r);
		if (s.length >= n) return vStr(s.slice(0, n));
		const pad = ' '.repeat(n - s.length);
		return vStr(right ? pad + s : s + pad);
	}
}
